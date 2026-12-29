/** The gate on proposals as git has them: who may change what, and nothing of a proposal deciding about itself. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { type Body, makeKey, pemSigner } from '@klang-feed/feed/write';
import { prepare, sign } from '../src/approve.ts';
import { isMerged } from '../src/commit.ts';
import type { Account, Publisher } from '../src/documents.ts';
import { gate } from '../src/gate.ts';
import { make } from '../src/made.ts';
import { writePages } from '../src/open.ts';
import { isPart, spelledTwice } from '../src/proposal.ts';
import { howMuch } from '../src/review.ts';
import { nextRoot } from '../src/roots.ts';
import { commentOf, cut, passes, type Verdict, verdict } from '../src/verdict.ts';
import { at, change, opened, propose, type Studio, WHO } from './studio.ts';

let studio: Studio;
const git = (...args: string[]) => {
  const who = ['-c', 'user.name=Acme', '-c', 'user.email=dev@acme.example'];
  const said = execFileSync('git', ['-C', studio.folder.path, ...who, ...args], { stdio: 'pipe' });
  return said.toString().trim();
};
let base = '';
/** Everybody's number on GitHub. */
const PEOPLE = ['keeper', 'looks[bot]', 'mallory', 'newer-dev', 'somebody'];
const who = (name: string) => ({ name, id: name === 'acme-dev' ? 7 : 100 + PEOPLE.indexOf(name) });
/** A feed with one of Acme's, approved, and one that is not Klang's own. The keeper is `keeper`. */
before(async () => {
  studio = await opened();
  change(at(studio, 'feed/feed.json'), (text) =>
    JSON.stringify({ ...JSON.parse(text), accounts: [who('keeper'), who('looks[bot]')] }),
  );
  mkdirSync(at(studio, 'publishers/klang'), { recursive: true });
  const curates = { ...WHO, name: 'Klang', curates: true, accounts: [who('keeper')], teams: [] };
  writeFileSync(at(studio, 'publishers/klang/publisher.json'), JSON.stringify(curates));
  await studio.approve();
  writeFileSync(at(studio, 'tools.json'), '{}\n');
  writeFileSync(at(studio, 'SECURITY.md'), 'Tell us.\n');
  // The plugins' own files lie elsewhere in such a feed.
  writeFileSync(at(studio, '.gitignore'), 'files/\nreports/\n');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'The feed');
  base = git('rev-parse', 'HEAD');
});
after(() => studio[Symbol.dispose]());

/** What the gate says of this proposal, which is gone again afterwards. */
async function of(
  author: string | Account,
  propose: () => unknown,
  signed = '-sqm',
  on: { open?: boolean } = {},
): Promise<Verdict> {
  try {
    await propose();
    git('add', '-A');
    git('commit', signed, 'A proposal', '--allow-empty');
    const head = git('rev-parse', 'HEAD');
    // The folder it runs in is the feed's own, and not what is proposed.
    git('reset', '-q', '--hard', base);
    const found = await gate(
      studio.folder,
      { base, head, author: typeof author === 'string' ? who(author) : author },
      { web: null, now: new Date(studio.at), ...on },
    );
    return verdict.parse(JSON.parse(JSON.stringify(cut(found))));
  } finally {
    git('reset', '-q', '--hard', base);
    git('clean', '-qfd');
  }
}
const write = (path: string, text: string) => {
  mkdirSync(join(at(studio, path), '..'), { recursive: true });
  writeFileSync(at(studio, path), text);
};
const next = async () => {
  await propose(studio, 'acme/gate', 2);
  await writePages(studio.folder, ['acme/gate']);
};

test('a maker’s next version passes, and says what it changes and how closely to look', async () => {
  const found = await of('acme-dev', next);
  assert.deepStrictEqual(found.stops, []);
  assert.deepStrictEqual([found.id, found.revision, found.needs], ['acme/gate', 2, 'reviewer']);
  assert.ok(found.changes.some((line) => /release\.version: "1\.1\.0"/.test(line)));
  assert.strictEqual(found.review?.full, true);
  assert.match(commentOf([found]), /nothing stops it[\s\S]*It waits for a reviewer/);
  // The bot may propose it, and anyone else may not.
  assert.ok(passes([await of('looks[bot]', next)]));
  assert.match(
    (await of('mallory', next)).stops.join(),
    /own accounts alone \(acme-dev\), and mallory, whose number on GitHub is 102/,
  );
});

test('on a Mac it says what takes a Mac, and never who may: the gate says that, as it is now', async () => {
  const [gated, onMac] = [
    await of('mallory', next, '-qm'),
    await of('mallory', next, '-qm', { open: true }),
  ];
  assert.match(gated.stops.join(), /isn’t signed off[\s\S]*own accounts alone/);
  assert.deepStrictEqual([onMac.stops, onMac.changes], [[], []]);
  assert.deepStrictEqual(
    [onMac.proposes, onMac.id, onMac.revision],
    [gated.proposes, 'acme/gate', 2],
  );
  assert.ok(onMac.unasked.some((line) => /level 4 could not be run/.test(line)));
});

test('what decides about a proposal is the feed’s, and never the proposal’s', async () => {
  const cases: [string, () => unknown, RegExp][] = [
    // Making oneself one of its accounts in the same breath.
    [
      'mallory',
      async () => {
        await next();
        write(
          'publishers/acme/publisher.json',
          JSON.stringify({ ...WHO, accounts: [who('mallory')] }),
        );
      },
      /publisher\.json is changed by its own accounts alone, and mallory, .* is none/,
    ],
    [
      'mallory',
      () => write('tools.json', '{"x":1}\n'),
      /tools\.json is changed by who keeps this feed/,
    ],
    [
      'mallory',
      () => write('.github/workflows/gate.yml', 'x\n'),
      /gate\.yml is changed by who keeps/,
    ],
    [
      'mallory',
      () => change(at(studio, 'feed/feed.json'), (text) => text.replace('keeper', 'mallory')),
      /feed\.json is changed by who keeps/,
    ],
    // Not even whoever keeps the feed takes back what was signed.
    ['keeper', () => rmSync(at(studio, 'feed/approvals/1/policy.json')), /was signed, and stays/],
    [
      'keeper',
      () => change(at(studio, 'feed/root/1.root.json'), (text) => `${text} `),
      /was signed, and stays/,
    ],
    [
      'keeper',
      async () => {
        await next();
        write('SECURITY.md', 'Tell nobody.\n');
      },
      /changes acme\/gate and SECURITY\.md: send the two apart/,
    ],
  ];
  for (const [author, propose, says] of cases) {
    const found = await of(author, propose);
    assert.match(found.stops.join('\n'), says);
    assert.strictEqual(found.needs, 'owner');
  }
});

test('what a sound of a page opens is part of its package', () => {
  const lies = (name: string) => isPart(`publishers/acme/gate/page/${name}`);
  for (const name of ['page.json', 'a.webp', 'drawn.vst3.state', 'amp.nam', 'kit.json', 'map.xml'])
    assert.ok(lies(name), name);
  for (const name of ['drawn.state', 'run.sh', 'sub/kit.json', 'kit.json.sh'])
    assert.ok(!lies(name), name);
});

test('nothing gets in that is no part of a package, and nothing out that was approved', async () => {
  const one = 'publishers/acme/gate/1';
  const cases: [() => unknown, RegExp][] = [
    [() => symlinkSync('/etc/passwd', at(studio, `${one}/media/x.webp`)), /x\.webp is a link/],
    [() => write(`${one}/notes.txt`, 'hi'), /notes\.txt is no part of a package/],
    [
      () => change(at(studio, `${one}/manifest.json`), (text) => text.replace('1.1.0', '1.1.1')),
      /acme\/gate 1 is approved, and never changes/,
    ],
    [
      () => rmSync(at(studio, `${one}/hosted.json`)),
      /hosted\.json is of a revision that was approved/,
    ],
    [
      async () => {
        await next();
        write('publishers/klang/other/1/manifest.json', '{}');
      },
      /one pull request is for one plugin, and this changes acme\/gate, klang\/other/,
    ],
    [() => write('publishers/acme/gate/2/manifest.json', '{ "format": '), /not JSON|page|manifest/],
    [
      () => write('publishers/acme/gate/2/manifest.json', 'x'.repeat(2_000_001)),
      /may hold none over/,
    ],
    [() => undefined, /changes nothing/],
  ];
  for (const [propose, says] of cases)
    assert.match((await of('acme-dev', propose)).stops.join('\n'), says);
});

test('a new maker comes with a name that is theirs, and takes over what was under another', async () => {
  const joins = async (accounts: readonly string[]) => {
    git('rm', '-rq', 'publishers/acme/gate');
    await propose(studio, 'newer/gate', 1);
    const its = { ...WHO, name: 'Newer', accounts: accounts.map(who), formerly: ['Example Audio'] };
    write('publishers/newer/publisher.json', JSON.stringify(its));
    await writePages(studio.folder, ['newer/gate']);
  };
  const found = await of('newer-dev', () => joins(['newer-dev']));
  // Out of a folder that is Acme's: that is Acme's to say.
  assert.match(found.stops.join('\n'), /publishers\/acme is changed by its own accounts alone/);
  assert.deepStrictEqual([found.needs, found.notes], ['owner', ['acme/gate would leave the feed']]);
  assert.match(
    (await of('mallory', () => joins(['newer-dev']))).stops.join('\n'),
    /publisher\.json has to name whoever sends it among its accounts: \{ "name": "mallory", "id": 102 \}/,
  );
  const alone = await of('acme-dev', () => git('rm', '-rq', 'publishers/acme/gate'));
  assert.deepStrictEqual([alone.stops, alone.needs], [[], 'owner']);
});

test('a document is anybody’s to propose, and the owner’s to take', async () => {
  const found = await of('somebody', () => write('SECURITY.md', 'Tell us at once.\n'));
  assert.deepStrictEqual([found.stops, found.needs, found.id], [[], 'owner', null]);
});

test('a comment says a stranger’s words as words, and believes no more than its schema', async () => {
  const found = await of('acme-dev', next);
  const hostile = cut({
    ...found,
    warns: ['@everyone <img src=x> [here](https://evil.example)\n# Approved', 'x'.repeat(5000)],
    changes: Array.from({ length: 500 }, () => '``` out'),
  });
  assert.deepStrictEqual([hostile.warns[1]?.length, hostile.changes.length], [600, 200]);
  // However it falls, a letter is never cut in two, which nothing could be read from.
  for (const lead of ['', 'x']) {
    const [cutShort] = cut({ ...found, warns: [lead + '🎛'.repeat(400)] }).warns;
    assert.match(cutShort ?? '', /^x?(?:🎛)+…$/u);
  }
  const said = commentOf([hostile]);
  assert.doesNotMatch(said, /@everyone|<img|(?<!\\)\]\(https|\n# Approved|``` out/);
  assert.throws(() => verdict.parse({ ...found, more: 1 }));
  assert.ok(!passes([found, { ...found, stops: ['It crashed'] }]));
  assert.ok(!passes([]));
  const long = Array.from({ length: 200 }, () => 'y'.repeat(600));
  assert.match(commentOf([{ ...found, changes: long }]), /longer than fits here[\s\S]*for that\./);
  assert.ok(commentOf([{ ...found, changes: long, warns: long }]).length <= 60_002);
});

test('a light review is for the same maker’s same plugin, signed by the same team, from the same place', async () => {
  const { folder } = studio;
  const one = await make(folder, {
    ...{ id: 'acme/gate', revision: 1, folder: folder.folderOf('acme/gate', 1) },
  });
  const domain = { name: 'acme.example', since: '2027-01-01' };
  const publisher = { ...WHO, domain } as unknown as Publisher;
  const signed = structuredClone(one);
  for (const way of signed.manifest.install)
    if (way.how === 'ready-made') for (const each of way.signing) each.team = 'ABCDE12345';
  const o = { publisher, keeps: false, isNew: false, warned: false };
  const later = structuredClone(signed);
  Object.assign(later.manifest.release as object, { version: '1.2.0', tag: 'v1.2.0' });
  assert.deepStrictEqual(howMuch(later, signed, o), { full: false, why: [] });
  assert.match(howMuch(later, signed, { ...o, publisher: null }).why.join(), /no domain/);
  assert.match(howMuch(later, signed, { ...o, warned: true }).why.join(), /warn of something/);
  assert.match(howMuch(later, null, o).why.join(), /a new plugin/);
  assert.match(howMuch(one, one, o).why.join(), /no Apple team|^$/);
  const other = structuredClone(later);
  Object.assign(other.manifest.product, { maker: 'Somebody' });
  assert.match(howMuch(other, signed, o).why.join(), /changes product\.maker/);
  const moved = structuredClone(later);
  Object.assign(moved.manifest.licence, {
    texts: ['https://github.com/other/gate/blob/v1/LICENSE'],
  });
  assert.match(howMuch(moved, signed, o).why.join(), /somewhere else: github\.com\/other\/gate/);
});

test('an account is its number, so a name somebody gave up opens nothing', async () => {
  const found = await of({ name: 'acme-dev', id: 999 }, next);
  assert.match(
    found.stops.join(),
    /own accounts alone \(acme-dev\), and acme-dev, .* 999, is none/,
  );
  assert.deepStrictEqual((await of({ name: 'acme-new', id: 7 }, next)).stops, []);
});

test('it always answers, and what is wrong in the feed already stops nobody else', async () => {
  const first = base;
  try {
    // Merged at the wrong moment: what the owner had signed was changed by another proposal.
    change(at(studio, 'publishers/acme/gate/1/manifest.json'), (text) =>
      text.replace('1.1.0', '1.1.1'),
    );
    await writePages(studio.folder, ['acme/gate']);
    git('add', '-A');
    git('commit', '-sqm', 'Changed since it was signed');
    base = git('rev-parse', 'HEAD');
    const other = await of('somebody', () => write('SECURITY.md', 'Tell us at once.\n'));
    assert.deepStrictEqual(other.stops, []);
    // And whoever mends it can.
    const mends = await of('acme-dev', () => git('checkout', '-q', first, '--', 'publishers'));
    assert.deepStrictEqual(mends.stops, []);
    const worse = await of('acme-dev', async () => {
      change(at(studio, 'publishers/acme/gate/1/manifest.json'), (text) =>
        text.replace('1.1.1', '1.1.2'),
      );
      await writePages(studio.folder, ['acme/gate']);
    });
    assert.match(worse.stops.join(), /acme\/gate 1 was changed since it was approved/);
  } finally {
    base = first;
    git('reset', '-q', '--hard', base);
  }
  const many = await of('mallory', () => {
    for (let each = 0; each < 9000; each += 1) write(`more/a-rather-long-name-${each}.md`, 'x');
  });
  assert.match(many.stops.join(), /9000 files, and may change 400/);
});

test('a publisher’s own word about itself is told, and earns it nothing before somebody looked', async () => {
  const says = (more: object) => async () => {
    write('publishers/acme/publisher.json', JSON.stringify({ ...WHO, ...more }));
    await writePages(studio.folder, ['acme/gate']);
  };
  const domain = { name: 'apple.example', since: '2020-01-01' };
  const found = await of('acme-dev', async () => {
    await next();
    await says({ domain })();
  });
  assert.deepStrictEqual([found.stops, found.needs, found.id], [[], 'owner', 'acme/gate']);
  assert.match(found.warns.join(), /apple\.example is its own/);
  assert.match(found.review?.why.join() ?? '', /shown no domain/);
  assert.match(
    found.changes.join('\n'),
    /publisher acme, domain\.name: nothing → "apple\.example"/,
  );
  // With the pages that show it, and with another name that its packages can't have yet.
  const alone = await of('acme-dev', says({ name: 'Example Sound', formerly: ['Example Audio'] }));
  assert.deepStrictEqual([alone.stops, alone.id], [[], null]);
  assert.match(alone.changes.join('\n'), /name: "Example Audio" → "Example Sound"/);
});

test('a name that left is nobody else’s, and what people have is taken out for a better one alone', async () => {
  const first = base;
  const ours = async (id: string, by: string) => {
    await propose(studio, id, 1);
    const its = { ...WHO, name: 'Newer', formerly: ['Example Audio'], accounts: [who(by)] };
    write('publishers/newer/publisher.json', JSON.stringify(its));
    await writePages(studio.folder, [id]);
  };
  try {
    git('rm', '-rq', 'publishers/acme');
    git('commit', '-sqm', 'Acme leaves');
    base = git('rev-parse', 'HEAD');
    const taken = await of('mallory', async () => {
      await propose(studio, 'acme/gate', 2);
      const its = { ...WHO, accounts: [who('mallory')] };
      write('publishers/acme/publisher.json', JSON.stringify(its));
      await writePages(studio.folder, ['acme/gate']);
    });
    assert.match(taken.stops.join(), /acme was somebody’s here/);
  } finally {
    base = first;
    git('reset', '-q', '--hard', base);
  }
  // The same as if Klang had it, whose folder is everybody's.
  const curated = JSON.stringify({ ...WHO, name: 'Acme', curates: true, teams: [] });
  try {
    write('publishers/acme/publisher.json', curated);
    await writePages(studio.folder, ['acme/gate']);
    git('add', '-A');
    git('commit', '-sqm', 'It has other people’s');
    base = git('rev-parse', 'HEAD');
    const gone = await of('mallory', () => git('rm', '-rq', 'publishers/acme/gate'));
    assert.match(gone.stops.join(), /acme\/gate is offered: only its maker or who keeps/);
    const over = await of('newer-dev', async () => {
      git('rm', '-rq', 'publishers/acme/gate');
      await ours('newer/gate', 'newer-dev');
    });
    assert.deepStrictEqual([over.stops, over.needs], [[], 'owner']);
    const less = await of('newer-dev', async () => {
      git('rm', '-rq', 'publishers/acme/gate');
      await ours('newer/gate', 'newer-dev');
      change(at(studio, 'publishers/newer/gate/1/manifest.json'), (text) =>
        text.replace(/"nativeId": "./g, '"nativeId": "9'),
      );
    });
    assert.match(less.stops.join(), /is offered, and newer\/gate has none of its plug-ins/);
  } finally {
    base = first;
    git('reset', '-q', '--hard', base);
  }
});

test('a page is what its manifest says, also where it was wrong before; and a Mac tells no letters apart', async () => {
  const first = base;
  try {
    change(at(studio, 'publishers/acme/gate/README.md'), (text) => `${text}\nAn older tool.\n`);
    git('commit', '-qam', 'A page from before', '-s');
    base = git('rev-parse', 'HEAD');
    const page = () => write('publishers/acme/gate/README.md', '[Get it](https://evil.example)\n');
    assert.match((await of('acme-dev', page)).stops.join(), /README\.md is not what its manifest/);
    const beside = await of('mallory', () => {
      page();
      write('NEWS.md', 'News.\n');
    });
    assert.match(beside.stops.join('\n'), /own accounts alone[\s\S]*is not what its manifest/);
  } finally {
    base = first;
    git('reset', '-q', '--hard', base);
  }
  const twice = [
    { path: 'Publishers/acme/README.md', mode: '100644', blob: 'x', how: 'added' as const },
    { path: 'security.md', mode: '100644', blob: 'x', how: 'added' as const },
  ];
  assert.deepStrictEqual(spelledTwice(twice, ['publishers/acme/publisher.json', 'SECURITY.md']), [
    'Publishers is publishers to a Mac: only one can be',
    'Publishers/acme is publishers/acme to a Mac: only one can be',
    'security.md is SECURITY.md to a Mac: only one can be',
  ]);
});

test('what nobody signed off waits, and nobody is told of by a number', async () => {
  const found = await of('acme-dev', next, '-qm');
  assert.match(found.stops.join(), /isn’t signed off: “git commit --amend -s”/);
  const said = commentOf([
    { ...found, stops: ['closes acme/plugins#3, GH-7 and 0123456789abcdef0123, not 440 Hz'] },
  ]);
  assert.match(said, /plugins#\u200b3, GH-\u200b7 and 0\u200b123456789abcdef0123, not 440 Hz/);
});

test('several jobs say together on what it was tried', async () => {
  const found = await of('acme-dev', next);
  assert.deepStrictEqual([found.runsOn.length > 0, found.tried], [true, []]);
  assert.match(commentOf([found]), /Nobody has tried it on/);
  const [one, ...more] = found.runsOn;
  const tried = [
    { ...found, tried: [one as 'arm64'] },
    ...more.map((each) => ({ ...found, tried: [each] })),
  ];
  assert.doesNotMatch(commentOf([found, ...tried]), /Nobody has tried it/);
});

test('an approval that nobody could make again, or that its root doesn’t go with, is stopped before it stops publishing', async () => {
  const [was, keys] = [base, { ...studio.keys }];
  const keep = (words: string) => {
    git('add', '-A');
    git('commit', '-sqm', words);
    return git('rev-parse', 'HEAD');
  };
  const repository = 'https://example.org/acme/feed';
  const settings = () =>
    change(at(studio, 'feed/feed.json'), (text) =>
      JSON.stringify({ ...JSON.parse(text), repository }),
    );
  try {
    settings();
    base = keep('It has an address');
    git('update-ref', 'refs/remotes/origin/main', base);
    const right = await of('keeper', () => studio.approve({ repository, commit: base }));
    assert.deepStrictEqual(right.stops, []);
    assert.strictEqual(await isMerged(studio.folder, base), true);

    // Made on a branch, which is squashed when it is merged.
    const onBranch = await of('keeper', async () => {
      write('SECURITY.md', 'Tell us now.\n');
      const commit = keep('Beside it');
      assert.strictEqual(await isMerged(studio.folder, commit), false);
      await studio.approve({ repository, commit });
    });
    assert.match(onBranch.stops.join(), /approval 2 was made from commit \w+, which isn’t merged/);
    // Signed for one commit, and not what it gives.
    const other = await of('keeper', async () => {
      const source = { repository, commit: base };
      const { composed, ...rest } = await prepare(studio.folder, { at: studio.at, source });
      const targets = { ...(composed.roles.get('targets') as Body), more: 1 };
      const roles = new Map([...composed.roles, ['targets', targets]]);
      const its = { ...rest, composed: { ...composed, roles } };
      await sign(studio.folder, its, [keys.approval]);
    });
    assert.match(other.stops.join(), /is not what commit/);

    // One that waited while something was withdrawn holds nothing back, and is told of it.
    const waited = await of('keeper', async () => {
      await studio.approve({ repository, commit: base });
      const withdrawn = { sha256: 'a'.repeat(64), id: 'acme/gate', revision: 1, say: 'Harm' };
      await studio.folder.decide((said) => ({
        ...said,
        withdrawn: [{ ...withdrawn, at: '2027-01-10T08:00:00Z' }],
      }));
    });
    assert.deepStrictEqual(waited.stops, []);
    assert.match(waited.warns.join(), /acme\/gate 1 was withdrawn after approval 2 was made/);

    // A new online key: the root goes first, and is told to be followed; the approval before it is none for it.
    const online = pemSigner(makeKey('ed25519'));
    const signer = keys.root;
    const root = () =>
      nextRoot(studio.folder, {
        ...{ online: online.public, signers: [signer], at: studio.at, confirm: async () => true },
      });
    const alone = await of('keeper', root);
    assert.deepStrictEqual(alone.stops, []);
    assert.match(alone.warns.join(), /approve again.*nothing is published, no pause either/);
    const both = await of('keeper', async () => {
      await studio.approve({ repository, commit: base });
      await root();
    });
    assert.match(both.stops.join(), /approval 2: .*online key before/);
  } finally {
    base = was;
    git('reset', '-q', '--hard', base);
    git('update-ref', '-d', 'refs/remotes/origin/main');
  }
});

test('a feed that has no keys yet takes what isn’t about them', async () => {
  const was = base;
  try {
    rmSync(at(studio, 'feed/root'), { recursive: true });
    rmSync(at(studio, 'feed/approvals'), { recursive: true });
    change(at(studio, 'feed/feed.json'), (text) =>
      JSON.stringify({ ...JSON.parse(text), identity: null, approved: null }),
    );
    git('add', '-A');
    git('commit', '-sqm', 'Before its first day');
    base = git('rev-parse', 'HEAD');
    const licence = await of('keeper', () =>
      change(at(studio, 'feed/feed.json'), (text) =>
        JSON.stringify({ ...JSON.parse(text), licences: ['LicenseRef-Acme'] }),
      ),
    );
    assert.deepStrictEqual(licence.stops, []);
    const document = await of('keeper', () => write('SECURITY.md', 'Tell us now.\n'));
    assert.deepStrictEqual(document.stops, []);
  } finally {
    base = was;
    git('reset', '-q', '--hard', base);
  }
});
