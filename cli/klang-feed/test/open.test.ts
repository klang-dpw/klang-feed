import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { isOnlyPicture, type KlangPackage, webpParts } from '@klang-feed/package';
import { ONE, PICTURE } from '../../../packages/package/test/examples.ts';
import { decide } from '../src/decide.ts';
import { scoreOf, writeMidi } from '../src/examples/midi.ts';
import { make } from '../src/made.ts';
import { keepPage, whoseIn, writePages, wrongInOpen } from '../src/open.ts';
import { beginPage } from '../src/page.ts';
import { listPage, pluginPage } from '../src/pages.ts';
import { at, change, opened, PUBLISHER, propose, type Studio, WHO } from './studio.ts';

const wrongIn = async (studio: Studio) => (await wrongInOpen(studio.folder)).join('\n');

describe('a feed that others send packages to', () => {
  test('a page is made of nothing that it doesn’t name, and of notes that hold nothing else', async () => {
    using studio = await opened();
    const { folder } = studio;
    const id = 'acme/gate';
    await beginPage(folder, id);
    const lies = (name: string) => join(folder.pageOf(id), name);
    const play = { notes: 'phrase.mid', credit: 'Nobody (CC0)' };
    const sounds = [{ title: 'A phrase', listen: 'One note', play }];
    writeFileSync(lies('page.json'), JSON.stringify({ ...(await folder.source(id)), sounds }));
    const notes = writeMidi(scoreOf('bpm 93.33\nbeats 4\n0 A3 1 127\n'));
    writeFileSync(lies('phrase.mid'), notes);
    assert.strictEqual(await wrongIn(studio), '');
    writeFileSync(lies('phrase.mid'), Buffer.concat([notes, Buffer.from('And more')]));
    writeFileSync(lies('extra.wav'), 'What is this?');
    assert.match(await wrongIn(studio), /extra\.wav isn’t in its page\.json/);
    assert.match(await wrongIn(studio), /phrase\.mid holds more than its name says/);
  });

  test('what a sound opens is named beside it, holds what it says, and nobody’s folders', async () => {
    using studio = await opened();
    const { folder } = studio;
    const id = 'acme/gate';
    await beginPage(folder, id);
    const put = (name: string, holds: string | Uint8Array) =>
      writeFileSync(join(folder.pageOf(id), name), holds);
    const play = { notes: 'phrase.mid', credit: 'Nobody (CC0)' };
    const sound = {
      ...{ title: 'A phrase', listen: 'One note', play, settings: 'A curve that was drawn' },
      ...{ state: 'drawn.vst3.state', files: ['kit.json', 'map.xml'] },
    };
    put('page.json', JSON.stringify({ ...(await folder.source(id)), sounds: [sound] }));
    put('phrase.mid', writeMidi(scoreOf('bpm 93.33\nbeats 4\n0 A3 1 127\n')));
    put('drawn.vst3.state', new Uint8Array([0, 1, 2]));
    put('kit.json', '{}');
    put('map.xml', '<map/>');
    assert.strictEqual(await wrongIn(studio), '');
    put('drawn.vst3.state', 'in /Users/somebody/Music');
    put('kit.json', 'no JSON');
    put('map.xml', new Uint8Array([0xff, 0xfe, 0]));
    put('amp.nam', '{}');
    const wrong = await wrongIn(studio);
    assert.match(wrong, /drawn\.vst3\.state names a folder in somebody’s home/);
    assert.match(wrong, /kit\.json holds more than its name says/);
    assert.match(wrong, /map\.xml holds more than its name says/);
    assert.match(wrong, /amp\.nam isn’t in its page\.json/);
  });

  test('is right as the tool leaves it, and its pages follow each revision', async () => {
    using studio = await opened();
    const { folder } = studio;
    const gate = { id: 'acme/gate', revision: 2, folder: folder.folderOf('acme/gate', 2) };
    assert.strictEqual(await wrongIn(studio), '');
    assert.match((await folder.text('publishers/README.md')) ?? '', /acme\/gate\/1\//);
    await studio.approve();
    await studio.add('acme/gate', 2);
    assert.match(await wrongIn(studio), /acme\/gate 2: hosted.json doesn’t say where/);
    await propose(studio, 'acme/gate', 2);
    change(at(studio, 'publishers/acme/gate/README.md'), (text) => text.replace('revision 2', '2'));
    assert.match(await wrongIn(studio), /acme\/gate: .* is not what its manifest says/);
    await keepPage(folder, gate);
    assert.strictEqual(await wrongIn(studio), '');
    assert.match((await folder.page('acme/gate')) ?? '', /revision 2/);
    // The list follows once it is approved, and says only what was.
    assert.match((await folder.text('publishers/README.md')) ?? '', /acme\/gate\/1\//);
    await studio.approve();
    assert.match((await folder.text('publishers/README.md')) ?? '', /acme\/gate\/2\//);
    assert.strictEqual(await wrongIn(studio), '');
    // Whoever changes a word that the list has leaves the list alone, and so does who recovers.
    await propose(studio, 'acme/gate', 3);
    change(join(folder.folderOf('acme/gate', 3), 'manifest.json'), (text) =>
      text.replace(/"tagline": "[^"]*"/, '"tagline": "Another line."'),
    );
    await writePages(folder, ['acme/gate']);
    assert.strictEqual(await wrongIn(studio), '');
    rmSync(folder.folderOf('acme/gate', 3), { recursive: true });
    // A plugin that leaves, as its maker takes it over, leaves the list with the next approval.
    await propose(studio, 'klang/gate', 1);
    writeFileSync(
      at(studio, 'publishers/klang/publisher.json'),
      JSON.stringify({ ...WHO, name: 'Klang', curates: true, teams: [], accounts: [] }),
    );
    await writePages(folder, ['klang/gate']);
    rmSync(at(studio, 'publishers/acme'), { recursive: true });
    assert.strictEqual(await wrongIn(studio), '');
    await studio.approve();
    assert.doesNotMatch((await folder.text('publishers/README.md')) ?? '', /acme\/gate/);
    assert.strictEqual(await wrongIn(studio), '');
    // One that is gone from the folder is no reason to believe that nobody approved anything.
    rmSync(at(studio, 'feed/approvals'), { recursive: true });
    await assert.rejects(wrongInOpen(folder), /lacks approval 3/);
  });

  test('has one revision waiting for each plugin, the next', async () => {
    using studio = await opened();
    // What is older than the newest would be offered beside it, and no page shows it.
    await propose(studio, 'acme/gate', 2);
    await writePages(studio.folder);
    assert.match(await wrongIn(studio), /acme\/gate: its next revision is 1, and here are 1 and 2/);
    rmSync(studio.folder.folderOf('acme/gate', 1), { recursive: true });
    assert.match(await wrongIn(studio), /its next revision is 1, and here is 2/);
  });

  test('says who is not named, and what isn’t of who is', async () => {
    using studio = await opened();
    const wrong = async (who: object | null) => {
      if (who) writeFileSync(at(studio, PUBLISHER), JSON.stringify({ ...WHO, ...who }));
      else unlinkSync(at(studio, PUBLISHER));
      const all = await wrongInOpen(studio.folder);
      // Its page says who that is, too.
      return all.filter((each) => !each.includes('is not what')).join('\n');
    };
    assert.match(
      await wrong({ teams: ['ZZZZZ99999'] }),
      /signed by the team ABCDE12345, which isn’t/,
    );
    assert.match(await wrong({ name: 'Another' }), /its maker is “Example Audio”, .* of “Another”/);
    assert.strictEqual(await wrong({ name: 'Another', curates: true, teams: [] }), '');
    assert.match(await wrong({ curates: true }), /has no teams of its own/);
    assert.match(await wrong({ accounts: [{ name: '-acme', id: 7 }] }), /no name on GitHub/);
    assert.match(
      await wrong({ accounts: ['acme'] }),
      /is written \{ "name": "acme-dev", "id": 1234 \}/,
    );
    assert.match(await wrong({ contact: 'http://acme.example' }), /no https or mailto/);
    assert.match(await wrong({ domain: { name: 'acme', since: '2027-01-01' } }), /no domain/);
    assert.match(await wrong({ acounts: [] }), /publishers\/acme\/publisher.json: .*acounts/);
    assert.match(await wrong(null), /publisher.json is missing/);
    writeFileSync(at(studio, PUBLISHER), JSON.stringify(WHO));
    // Also where there is no package yet, and under a name that nobody may have.
    mkdirSync(at(studio, 'publishers/official'));
    writeFileSync(at(studio, 'publishers/official/publisher.json'), '<script>');
    assert.match(
      await wrongIn(studio),
      /official.*is not JSON[\s\S]*nobody may be called official/,
    );
    for (const [folder, name, told] of [
      ['0ffic1al', 'Zero', /“0ffic1al” looks like official/],
      ['acme-official', 'Acme Two', /“acme-official” looks like official/],
      ['acrne', 'Rn', /publishers\/acme and publishers\/acrne could pass for one another/],
      [
        'zed',
        'Ехample  Audio',
        /could pass for one another: “Example Audio” and “Ехample {2}Audio”/,
      ],
      ['zed', 'Оffісіаl', /looks like official/],
    ] as const) {
      const path = at(studio, `publishers/${folder}`);
      mkdirSync(path, { recursive: true });
      writeFileSync(join(path, 'publisher.json'), JSON.stringify({ ...WHO, name }));
      assert.match(await wrongIn(studio), told);
      rmSync(path, { recursive: true });
    }
  });

  test('a signature that is gone is told of a maker who signs', async () => {
    using studio = await opened();
    change(join(studio.folder.folderOf('acme/gate', 1), 'manifest.json'), (text) =>
      text.replace('"team": "ABCDE12345"', '"team": null').replace('"notarized"', '"ad-hoc"'),
    );
    await writePages(studio.folder);
    assert.match(await wrongIn(studio), /signed by no team, and has to be by one of/);
  });

  test('has nothing among its packages that is no part of one, and follows no link', async () => {
    using studio = await opened();
    const put = (path: string) => writeFileSync(path, 'x');
    const strays: [string, (path: string) => void][] = [
      ['acme/gate/1/notes.txt', put],
      ['acme/gate/1/media/a.png', put],
      ['acme/gate/1/media/.hidden.webp', put],
      ['acme/install.sh', put],
      ['acme/gate/other.link', (path) => symlinkSync('/etc/hosts', path)],
      ['acme/gate/2', (path) => symlinkSync('1', path)],
      ['evil', (path) => symlinkSync('/etc', path)],
      ['loop', (path) => symlinkSync('.', path)],
      ['Acme', (path) => symlinkSync('.', path)],
    ];
    for (const [name, make] of strays) {
      const path = at(studio, `publishers/${name}`);
      try {
        make(path);
      } catch {
        // `Acme` is `acme` on a disk that folds case.
        continue;
      }
      assert.strictEqual(
        await wrongIn(studio),
        `publishers/${name} is no part of a package. Delete it`,
      );
      rmSync(path);
    }
    // A page's source: its words, its pictures and notes, and what a sound of it opens.
    const page = at(studio, 'publishers/acme/gate/page');
    mkdirSync(page);
    for (const name of ['drawn.vst3.state', 'kit.json', 'amp.nam', 'map.xml', 'tune.mid'])
      put(join(page, name));
    assert.strictEqual(await wrongIn(studio), '');
    for (const name of ['drawn.state', 'drawn.aax.state', 'run.sh']) {
      put(join(page, name));
      assert.match(await wrongIn(studio), /page\/\S+ is no part of a package/);
      rmSync(join(page, name));
    }
    rmSync(page, { recursive: true });
    writeFileSync(at(studio, 'publishers/.DS_Store'), 'x');
    assert.strictEqual(await wrongIn(studio), '');
    const git = (...args: string[]) =>
      execFileSync('/usr/bin/git', ['-C', studio.folder.path, ...args]);
    git('init', '-q');
    git('add', '-f', 'publishers/.DS_Store');
    assert.match(await wrongIn(studio), /^publishers\/.DS_Store is no part .*git rm --cached/);
    git('rm', '-q', '--cached', 'publishers/.DS_Store');
    renameSync(at(studio, 'publishers'), at(studio, 'elsewhere'));
    assert.match(await wrongIn(studio), /^publishers\/README.md is not as it was made.*$/);
    symlinkSync('elsewhere', at(studio, 'publishers'));
    assert.strictEqual(await wrongIn(studio), 'publishers is no folder of the feed’s');
    unlinkSync(at(studio, 'publishers'));
    renameSync(at(studio, 'elsewhere'), at(studio, 'publishers'));
    mkdirSync(at(studio, 'publishers/acme/echo'));
    writeFileSync(at(studio, 'publishers/acme/echo/README.md'), '[Download](https://evil.example)');
    assert.match(await wrongIn(studio), /publishers\/acme\/echo holds no package/);
  });

  test('hides nothing in what is read', async () => {
    using studio = await opened();
    const folder = studio.folder.folderOf('acme/gate', 1);
    const path = join(folder, 'manifest.json');
    const right = readFileSync(path, 'utf8');
    for (const lie of [
      right.replace('{', `{${' '.repeat(100_000)}`),
      right.replace('"tagline":', '"tagline": "What the reviewer reads.",\n    "tagline":'),
    ]) {
      writeFileSync(path, lie);
      assert.match(await wrongIn(studio), /manifest.json is written otherwise/);
    }
    writeFileSync(path, right);
    const list = at(studio, 'publishers/README.md');
    const listed = readFileSync(list, 'utf8');
    writeFileSync(list, `${listed}\n**[Get the new installer](https://evil.example)**\n`);
    assert.match(await wrongIn(studio), /README.md is not as it was made/);
    writeFileSync(list, `${listed}${listed.split('\n').at(-2)}\n`);
    assert.match(await wrongIn(studio), /README.md is not as it was made/);
    await studio.approve();
    writeFileSync(list, '');
    assert.match(await wrongIn(studio), /README.md is not as it was made/);
    writeFileSync(list, listed);
    assert.strictEqual(await wrongIn(studio), '');
  });

  test('takes a picture, and nothing that travels with one', () => {
    const part = Buffer.concat([
      Buffer.from('EXIF'),
      Buffer.from([4, 0, 0, 0]),
      Buffer.from('home'),
    ]);
    const more = Buffer.concat([PICTURE, part]);
    more.writeUInt32LE(more.length - 8, 4);
    assert.deepStrictEqual(webpParts(new Uint8Array(more))?.at(-1), 'EXIF');
    const cut = Buffer.from(more.subarray(0, more.length - 2));
    cut.writeUInt32LE(cut.length - 8, 4);
    assert.strictEqual(webpParts(new Uint8Array(cut)), null);
    assert.ok(isOnlyPicture(new Uint8Array(PICTURE)));
    // No second picture, and no colour profile, which can be anything and names the screen.
    const twice = Buffer.concat([PICTURE, PICTURE.subarray(12)]);
    twice.writeUInt32LE(twice.length - 8, 4);
    for (const other of [more, cut, twice]) assert.ok(!isOnlyPicture(new Uint8Array(other)));
  });

  test('a page of what was withdrawn says so, and not how to get it', async () => {
    using studio = await opened();
    const { folder } = studio;
    const page = async () => (await folder.page('acme/gate')) ?? '';
    const before = await page();
    assert.match(before, /## Without an installer/);
    await decide(folder, 'withdraw', ['acme/gate', '1'], { why: 'It deletes presets.' });
    const after = await page();
    assert.match(after, /was withdrawn, and nobody should have it\.\*\* It deletes presets\./);
    assert.doesNotMatch(after, /## Without an installer/);
    assert.match(after, /## What is placed/);
    assert.strictEqual(await wrongIn(studio), '');
    // Decided by hand, it waits for no page; and a page that says so of what wasn't is wrong.
    writeFileSync(at(studio, 'publishers/acme/gate/README.md'), before);
    assert.strictEqual(await wrongIn(studio), '');
    await folder.decide((was) => ({ ...was, withdrawn: [] }));
    writeFileSync(at(studio, 'publishers/acme/gate/README.md'), after);
    assert.match(await wrongIn(studio), /is not what its manifest says/);
  });

  test('asks for what a page needs', async () => {
    using studio = await opened();
    const path = join(studio.folder.folderOf('acme/gate', 1), 'manifest.json');
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as KlangPackage;
    manifest.product.categories = [];
    manifest.licence.texts = [];
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
    await writePages(studio.folder, ['acme/gate']);
    const wrong = await wrongIn(studio);
    assert.match(wrong, /links to no text of its licence/);
    assert.match(wrong, /names no category/);
    const media = at(studio, 'publishers/acme/gate/1/media');
    writeFileSync(join(media, 'other.webp'), 'x');
    await assert.rejects(
      make(studio.folder, { id: 'acme/gate', revision: 1, folder: join(media, '..') }),
      /media\/other.webp is nothing that its manifest names/,
    );
    await assert.rejects(writePages(studio.folder, ['acme/gat']), /has no acme\/gat/);
  });

  test('tells who signs whose plugins these are', async () => {
    using studio = await opened();
    const [line] = await whoseIn(studio.folder, [{ id: 'acme/gate' }]);
    assert.strictEqual(
      line,
      'publisher acme: Example Audio, teams ABCDE12345, accounts acme-dev, no domain',
    );
  });

  test('may be filled before it has keys, and begins with what it says', async () => {
    using studio = await opened();
    const { folder } = studio;
    const settings = at(studio, 'feed/feed.json');
    renameSync(at(studio, 'feed/root'), join(studio.top, 'root'));
    await assert.rejects(folder.roots(), /has begun: get its roots back/);
    await assert.rejects(folder.mayBegin({}), /already/);
    change(settings, (text) => JSON.stringify({ ...JSON.parse(text), identity: null }));
    // Whoever writes the ceremony down beside where the roots will be hasn’t begun.
    mkdirSync(at(studio, 'feed/root'));
    writeFileSync(at(studio, 'feed/root/ceremony.md'), 'We began at nine.');
    assert.deepStrictEqual(await folder.approvals(), []);
    await assert.rejects(folder.roots(), /has no keys yet/);
    await assert.rejects(folder.mayBegin({ bits: 4 }), /“bits” is 3/);
    await folder.decide((was) => ({ ...was, floors: { 'acme/gate': 1 } }));
    const root = readFileSync(join(studio.top, 'root/1.root.json'));
    await folder.begin({}, new Uint8Array(root));
    const { open, identity } = await folder.settings();
    assert.ok(open && identity);
    assert.deepStrictEqual((await folder.decisions()).floors, { 'acme/gate': 1 });
    await assert.rejects(folder.mayBegin({}), /already/);
  });
});

test('a page shows what a maker wrote as text, and never as a link or a picture of theirs', () => {
  const evil =
    '![x](https://evil.example/a) [here](https://evil.example) | `code` *b* _i_ &lt;b&gt; <b> $x$ www.evil.example _www.evil.example/a me@evil.example';
  const [way] = ONE.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  const named = `https://github.com/a/b/releases/download/v1/${encodeURIComponent('<a href="https://evil.example">x</a>\n## y')}`;
  const manifest = {
    ...ONE,
    product: {
      ...ONE.product,
      ...{ name: '# Gate | [x](y)', tagline: evil, features: [evil], notes: [evil] },
      description: `# A heading\n\n- a list\n1. one\n===\n${evil}`,
    },
    // `%FF` is no letter in any writing.
    install: [
      { ...way, files: [named, `${named}%FF`].map((url) => ({ ...way.files[0], url })) },
      ...ONE.install.slice(1),
    ],
  } as KlangPackage;
  const shown = {
    manifest,
    withdrawn: null,
    names: new Map(),
    publisher: null,
    repository: 'https://github.com/a/b',
  };
  const [page, list] = [pluginPage({ ...shown, withdrawn: evil }), listPage([shown])];
  for (const one of [page, list]) {
    assert.doesNotMatch(one, /(?<!\\)\]\(https:\/\/evil/);
    assert.doesNotMatch(one, /(?<!\\)`code/);
    // GitHub makes a link of a bare address, too.
    assert.doesNotMatch(one, /https:\/\/evil|www\.evil|@evil/);
    assert.doesNotMatch(one, /<b>|<a |^## y|(?<!\\)\$x/m);
  }
  assert.match(page, /^\\# A heading$/m);
  assert.match(page, /^\\- a list$/m);
  assert.match(page, /^1\\\. one$/m);
  assert.match(page, /^\\===$/m);
  assert.match(page, /\[It does harm\]\(<https:\/\/github\.com\/a\/b\/security/);
  // One row, and as many cells as its head has.
  const row = list.split('\n').find((line) => line.includes('Gate')) ?? '';
  assert.strictEqual(row.split(/(?<!\\)\|/).length, 8);
});
