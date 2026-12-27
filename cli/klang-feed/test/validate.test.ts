/**
 * Validation against a server that behaves as the web does on its bad days. Everything is the real code; only where the
 * names lead is another machine: this one.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, beforeEach, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { ONE, PICTURE } from '../../../packages/package/test/examples.ts';
import { UNDECIDED } from '../src/documents.ts';
import { FeedFolder } from '../src/folder.ts';
import { make } from '../src/made.ts';
import { newer } from '../src/validate/files.ts';
import { Reports, type Validated, validate } from '../src/validate/index.ts';
import { isUnsure, keepsBack, pausesOf, type Report, toldOf } from '../src/validate/report.ts';
import { isPublic, NotNow, Refused } from '../src/validate/web.ts';
import { asked, bytes, home, json, page, type Serve, sites, to, WORLD, web } from './world.ts';

/** There is one, and it says this. */
const only = (all: readonly string[], what: string | RegExp) => {
  assert.strictEqual(all.length, 1, all.join('\n'));
  if (typeof what === 'string') assert.ok(all[0]?.includes(what), all[0]);
  else assert.match(all[0] ?? '', what);
};
const says = (text: string) => (error: Error) => error.message.includes(text);
const HOUR = 3_600_000;
const START = Date.parse('2027-01-01T04:00:00Z');
const FILE = Buffer.from('a plugin, packed');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const COMMIT = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);

let root = '';
after(() => rmSync(root, { recursive: true, force: true }));
const ADDRESS = (name: string) =>
  `https://github.com/example/${name}/releases/download/v1.0/${name}.zip`;
/** A package of its own in every way that validation compares, which is right in every way. */
function packageOf(name: string): KlangPackage {
  const repository = `https://github.com/example/${name}`;
  const code = Buffer.from(name.padEnd(16).slice(0, 16)).toString('hex');
  const bundle = ONE.contents.bundles.find(({ format }) => format === 'VST3');
  const [way] = ONE.install;
  if (!bundle || way?.how !== 'ready-made') throw new Error('the example is another one now');
  const component = { nativeId: code, name, plugin: name };
  const named = { ...bundle, name: `${name}.vst3`, components: [component] };
  const file = { for: ['arm64', 'x86_64'], archive: 'zip', bytes: FILE.length } as const;
  return {
    ...ONE,
    ...{ id: `example/${name}`, revision: 1 },
    product: {
      ...ONE.product,
      tagline: `The line of ${name}.`,
      summary: `What ${name} is for, in short.`,
      description: `All there is to say about ${name}.`,
    },
    links: { website: `https://${name}.example.org/`, manual: null, source: repository },
    licence: { ...ONE.licence, plugin: 'MIT', source: 'MIT', texts: [], mustAccept: false },
    media: ONE.media.map((each) => ({ ...each })),
    release: ONE.release && { ...ONE.release, tag: 'v1.0', publishedAt: '2026-12-01' },
    contents: { plugins: [{ name, kind: 'effect' }], bundles: [named], data: [] },
    install: [
      {
        ...{ how: 'ready-made', data: [], permission: null },
        files: [
          { ...file, for: [...file.for], sha256: sha(Buffer.from(name)), url: ADDRESS(name) },
        ],
        signing: [
          {
            bundle: named.name,
            for: ['arm64', 'x86_64'],
            level: 'ad-hoc',
            sealed: true,
            team: null,
          },
        ],
      },
    ],
    updates: { repository, tagPrefix: null, rolling: false },
  };
}
const release = (name: string, tag: string, day: string, digest: string | null) => ({
  ...{ tag_name: tag, prerelease: false, draft: false, published_at: `${day}T10:00:00Z` },
  assets: [{ name, size: name.length, digest, browser_download_url: ADDRESS(name) }],
});
const tags =
  (commit: string): Serve =>
  (_, response) =>
    void response.end(
      `001e# service=git-upload-pack\n0000003d${'c'.repeat(40)} refs/tags/v1.0\n0040${commit} refs/tags/v1.0^{}\n0000`,
    );
/** Its whole world, in order. */
function online(name: string) {
  const file = Buffer.from(name);
  sites.set(`${name}.example.org/`, page(`The home of ${name}`));
  sites.set(`github.com/example/${name}`, page(name));
  sites.set(`github.com/example/${name}/releases/download/v1.0/${name}.zip`, bytes(file, '"1"'));
  sites.set(`github.com/example/${name}.git/info/refs`, tags(COMMIT));
  sites.set(
    `api.github.com/repos/example/${name}/releases`,
    json([release(name, 'v1.0', '2026-12-01', `sha256:${sha(file)}`)]),
  );
  sites.set(
    `api.github.com/repos/example/${name}`,
    json({ full_name: `example/${name}`, archived: false, license: { spdx_id: 'MIT' } }),
  );
}
const folder = () => new FeedFolder(join(root, 'feed'));
/** The package in the feed, in place of the one before unless that is to stay. */
const put = (manifest: KlangPackage, keep = false) => {
  const top = join(root, 'feed/publishers', manifest.id);
  if (!keep) rmSync(top, { recursive: true, force: true });
  const into = join(top, String(manifest.revision));
  mkdirSync(join(into, 'media'), { recursive: true });
  writeFileSync(join(into, 'media/window.webp'), PICTURE);
  writeFileSync(join(into, 'manifest.json'), JSON.stringify(manifest));
};
const digestOf = async ({ id, revision }: KlangPackage) =>
  (await make(folder(), { id, revision, folder: folder().folderOf(id, revision) })).digest;
const held = (value: object) => {
  mkdirSync(join(root, 'feed/feed'), { recursive: true });
  const write = (name: string, what: object) =>
    writeFileSync(join(root, 'feed/feed', name), JSON.stringify(what));
  write('feed.json', { format: 'klang-feed-folder/1', bits: 4, repository: null });
  write('decisions.json', { ...UNDECIDED, ...value });
};
/** What a person paused of these, from their maker. */
const pausing = (names: readonly string[], reason: string) =>
  names.map((name) => ({
    ...{ id: `example/${name}`, revision: 1, way: 'maker', reason, since: '2027-01-02T04:00:00Z' },
  }));
/** What is paused for a report, from where. */
const pauses = (report: Report | null) =>
  pausesOf(report).map(({ place, why }) => ({ place, why }));

type More = Partial<Omit<Parameters<typeof validate>[0], 'offered'>> & {
  offered?: readonly KlangPackage[];
};
/** One run, `hours` after the first. What isn't said to be offered is. */
const run = async (hours: number, { offered, ...more }: More = {}): Promise<Validated> => {
  const all = offered ?? (await folder().revisions());
  return validate({
    ...{ folder: folder(), reports: new Reports(join(root, 'reports')), web: web() },
    offered: new Map(all.map(({ id, revision }) => [id, revision])),
    ...{ now: new Date(START + hours * HOUR), ...more },
  });
};
const at = (hours: number) => new Date(START + hours * HOUR);
/** What isn't right of the one package. */
const wrong = ({ reports }: Validated, name = 'gate') =>
  (reports.find((each) => each.package === `example/${name}`)?.checks ?? [])
    .filter(({ outcome }) => outcome !== 'passes')
    .map((each) => `${each.check} ${isUnsure(each) ? 'unsure' : each.outcome}`);
const reportIn = ({ reports }: Validated): Report => {
  const [report] = reports;
  if (!report) throw new Error('no report');
  return report;
};

beforeEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = mkdtempSync(join(tmpdir(), 'klang-validate-'));
  sites.clear();
  home.clear();
  asked.length = 0;
  put(packageOf('gate'));
  held({});
  online('gate');
});
const SITE = 'gate.example.org/';
const ZIP = 'github.com/example/gate/releases/download/v1.0/gate.zip';

test('a package that is right has nothing against it, and is not asked about again the same day', async () => {
  const first = await run(0);
  assert.deepStrictEqual(wrong(first), ['form.picture warns']);
  only(first.news, 'form.picture warns');
  const questions = asked.length;
  assert.ok(questions > 5);
  const again = await run(8);
  assert.strictEqual(asked.length, questions);
  assert.deepStrictEqual([wrong(again), again.news], [['form.picture warns'], []]);
  // The next day the links and the file are; what GitHub counts, once a week.
  await run(24);
  assert.ok(asked.slice(questions).includes(`HEAD ${ZIP}`));
  assert.ok(!asked.slice(questions).includes('GET api.github.com/repos/example/gate'));
  await run(24 * 8);
  assert.ok(asked.slice(questions).includes('GET api.github.com/repos/example/gate'));
});

test('what is written down is a report as klang-report/1 has it', async () => {
  // By a reader of schemas that shares nothing with what wrote the report.
  const reader = new URL('../../../conformance/readers/reference/schema.mjs', import.meta.url);
  const { valid } = await import(reader.href);
  const schema = JSON.parse(
    readFileSync(
      new URL('../../../spec/report/klang-report-1.schema.json', import.meta.url),
      'utf8',
    ),
  );
  sites.delete(SITE);
  held({
    accepted: [
      { id: 'example/gate', check: 'form.picture', why: 'A test.', by: 'me', until: '2027-02-01' },
    ],
  });
  await run(0);
  const kept = JSON.parse(readFileSync(join(root, 'reports/example/gate/1.json'), 'utf8'));
  assert.ok(valid(schema, kept));
  assert.ok(!valid(schema, { ...kept, levels: [7] }));
});

test('a dead link is news on the third try, over most of a day, and again once it is back', async () => {
  await run(0);
  sites.delete(SITE);
  const tries = [await run(24), await run(32), await run(40)];
  assert.deepStrictEqual(
    tries.map((each) => wrong(each).filter((one) => one.startsWith('link'))),
    [['link.gone unsure'], ['link.gone unsure'], ['link.gone warns']],
  );
  assert.deepStrictEqual(
    tries.map(({ news }) => news.length),
    [0, 0, 1],
  );
  assert.strictEqual(
    tries[2]?.news[0],
    'example/gate: link.gone warns, https://gate.example.org/: 404, since 2027-01-02',
  );
  assert.deepStrictEqual((await run(48)).news, []);
  online('gate');
  only((await run(56)).news, /link\.gone is right.* again$/);
});

test('where nobody has it yet, an address that isn’t there is said at once', async () => {
  const wrong = packageOf('gate');
  const file = 'https://github.com/example/gate/releases/download/v1.0/other.zip';
  const [way] = wrong.install;
  if (way?.how !== 'ready-made') throw new Error('lost');
  put({
    ...wrong,
    install: [{ ...way, files: way.files.map((each) => ({ ...each, url: file })) }],
  });
  const found = async (offered?: []) =>
    (await run(0, offered && { offered })).reports[0]?.checks.find(
      ({ check }) => check === 'file.gone',
    );
  assert.strictEqual((await found())?.outcome, 'not-run');
  rmSync(join(root, 'reports'), { recursive: true, force: true });
  assert.strictEqual((await found([]))?.outcome, 'stops');
});

test('a licence that is written otherwise is told as it is written', async () => {
  const was = packageOf('gate');
  for (const [said, meant] of [
    ['GPLv3', 'GPL-3.0'],
    ['gpl-3.0', 'GPL-3.0'],
    ['Apache 2.0', 'Apache-2.0'],
    ['MIT License', 'MIT'],
  ] as const) {
    put({ ...was, licence: { ...was.licence, plugin: said } });
    const { reports } = await run(0);
    const its = reports[0]?.checks.find(({ check }) => check === 'rights.licence');
    assert.match(its?.found ?? '', new RegExp(`it is written ${meant}$`));
  }
});

test('a file is passed on by a licence that was read, with its source beside it, or by its maker’s word', async () => {
  const was = packageOf('gate');
  const source = { sha256: 'a'.repeat(64), bytes: 9, archive: 'zip' } as const;
  const says = async (plugin: string, permission: object | null) => {
    const install = was.install.map((way) => ({ ...way, permission }));
    put({ ...was, licence: { ...was.licence, plugin }, install } as typeof was);
    const { reports } = await run(0);
    const its = reports[0]?.checks.find(({ check }) => check === 'rights.hosting');
    return its?.outcome === 'passes' ? null : its?.found;
  };
  const licence = { basis: 'licence', reference: null };
  for (const plugin of ['MIT', 'BSD-3-Clause', 'GPL-3.0', 'AGPL-3.0-or-later']) {
    assert.strictEqual(await says(plugin, { ...licence, source }), null);
    // Also under MIT: it can be built with something that asks for its source.
    assert.match(
      (await says(plugin, { ...licence, source: null })) ?? '',
      /has no source beside it$/,
    );
  }
  // One that a feed offers from its maker is not one that lets anyone pass it on.
  assert.match(
    (await says('LicenseRef-Free', { ...licence, source })) ?? '',
    /^LicenseRef-Free isn’t known to let anyone pass it on/,
  );
  const agreed = { basis: 'agreement', reference: 'letters/gate.md', source: null };
  assert.strictEqual(await says('LicenseRef-Free', agreed), null);
  assert.match(
    (await says('LicenseRef-Free', { ...agreed, reference: null })) ?? '',
    /doesn’t say where its maker’s word is kept$/,
  );
  assert.strictEqual(await says('GPL-3.0', { basis: 'own', reference: null, source: null }), null);
  assert.strictEqual(await says('MIT', null), null);
});

test('what is alike is said once', async () => {
  const at = {
    at: '2027-01-01T04:00:00Z',
    since: null,
    mark: null,
    compared: null,
    accepted: null,
  };
  const is = (check: string, outcome: string, about: string | null, found: string) =>
    ({
      ...at,
      check,
      outcome,
      about,
      found,
      expected: null,
      tries: outcome === 'stops' ? 1 : 0,
    }) as never;
  assert.deepStrictEqual(
    toldOf([
      is('release.newer', 'not-run', null, 'GitHub answers no more questions until 17:19'),
      is('rights.licence', 'not-run', null, 'GitHub answers no more questions until 17:19'),
      is('file.gone', 'stops', 'https://a.example/f.zip', '404'),
      is('file.changed', 'not-run', 'https://a.example/f.zip', '404'),
      is('form.duplicate', 'stops', 'bundle gate.vst3', 'also in klang/gate'),
      is('form.duplicate', 'stops', 'file abc', 'also in klang/gate'),
    ]),
    [
      'release.newer, rights.licence could not be checked: GitHub answers no more questions until 17:19',
      'file.gone stops, https://a.example/f.zip: 404',
      'form.duplicate stops: also in klang/gate: bundle gate.vst3, file abc',
    ],
  );
});

test('trying three times in a minute is one try', async () => {
  sites.delete(SITE);
  for (const minute of [0, 0.01, 0.02]) await run(minute);
  assert.ok(wrong(await run(0.03)).includes('link.gone unsure'));
});

test('and two are not three, however far apart', async () => {
  await run(0);
  sites.delete(SITE);
  await run(24);
  assert.ok(wrong(await run(48)).includes('link.gone unsure'));
  assert.ok(wrong(await run(72)).includes('link.gone warns'));
});

for (const [what, serve, found] of [
  ['an error page that says 200', page('404 – Not found'), 'link.hollow warns'],
  ['a parked name', page('This domain is for sale'), 'link.hollow warns'],
  ['an empty page', page('', 200), null],
  ['one that lets no program look', page('Stop', 403), 'link.hollow warns'],
  ['another address for good', to('https://new.example.org/gate', 301), 'link.moved notes'],
  ['another address for now', to('https://new.example.org/gate'), null],
  ['a sign-in', to('https://new.example.org/login?to=gate'), 'link.hollow warns'],
  ['a server in trouble', page('Oops', 503), 'link.gone unsure'],
  ['one that asks us to wait', page('Slow down', 429), 'link.hollow unsure'],
  ['one that never answers', () => {}, 'link.gone unsure'],
  ['a circle', to('https://gate.example.org/'), 'link.gone unsure'],
] as const)
  test(`a link that leads to ${what}`, async () => {
    sites.set(SITE, serve as Serve);
    sites.set('new.example.org/gate', page('The new home'));
    sites.set('new.example.org/login', page('Who are you?'));
    // Impatient where nobody answers, and nowhere else: a busy Mac keeps a right answer waiting too.
    const asking = what === 'one that never answers' ? { web: web({ quietMs: 200 }) } : {};
    const links = wrong(await run(0, asking)).filter((each) => each.startsWith('link'));
    if (found) assert.ok(links.includes(found));
    else assert.deepStrictEqual(links, []);
  });

const VIDEO = 'https://www.youtube.com/watch?v=aaaaaaaaaaa';
for (const [what, status, found] of [
  ['is there', 200, []],
  ['is gone', 404, ['link.gone warns']],
  ['may not be shown elsewhere', 401, ['link.gone warns']],
  // YouTube's bad day takes nobody's video away.
  ['nobody can tell of now', 503, ['link.gone not-run']],
] as const)
  test(`a video that ${what}`, async () => {
    // Its page would say that all is well, whatever it is: only this one is asked.
    home.set('www.youtube.com', [WORLD]);
    sites.set('www.youtube.com/oembed', page('{}', status));
    const videos = [{ url: VIDEO, title: 'A snare, tightened', by: 'Acme', language: 'en' }];
    const gate = packageOf('gate');
    put({ ...gate, links: { ...gate.links, videos } });
    for (const hours of [0, 24, 48]) await run(hours);
    const links = wrong(await run(72)).filter((each) => each.startsWith('link'));
    assert.deepStrictEqual(links, found);
    assert.ok(!asked.some((each) => each.includes('youtube.com/watch')));
  });

for (const home of [
  'http://127.0.0.1/',
  'http://[::1]/',
  'http://192.168.1.1/admin',
  'http://localhost/',
])
  test(`the network at home is never asked, also where a redirect leads to ${home}`, async () => {
    sites.set(SITE, to(home));
    const result = await run(0);
    // At once: no weather leads there.
    assert.ok(wrong(result).includes('link.gone warns'));
    assert.match(result.news.join(), /it leads to a local network|it names no host/);
  });

test('which addresses are out in the world', () => {
  const home = ['10.1.2.3', '100.64.0.1', '169.254.169.254', '172.31.0.1', '224.0.0.1', '0.0.0.0'];
  const six = [
    '::',
    '::1',
    '::ffff:192.168.1.1',
    '64:ff9b::c0a8:101',
    '2002:c0a8:101::',
    'fd00::1',
  ];
  for (const each of [...home, ...six, 'fe80::1', 'nonsense'])
    assert.deepStrictEqual([each, isPublic(each)], [each, false]);
  // IPv6 is not asked at all.
  assert.deepStrictEqual(
    [isPublic('140.82.121.4'), isPublic('2606:50c0:8000::153')],
    [true, false],
  );
});

test('a file that was replaced stops the package, also one of the same length under the same address', async () => {
  await run(0);
  const other = Buffer.from('etag');
  sites.set(ZIP, bytes(other, '"2"'));
  sites.set('api.github.com/repos/example/gate/releases', json([]));
  const result = await run(24);
  assert.ok(wrong(result).includes('file.changed stops'));
  assert.deepStrictEqual(pauses(reportIn(result)), [{ place: 'maker', why: 'file.changed' }]);
  // Put back, it is offered again with nobody's help.
  online('gate');
  assert.deepStrictEqual(pauses(reportIn(await run(32))), []);
});

test('a file is compared whole before it is called another, and one that broke off says nothing', async () => {
  // What GitHub states is wrong; the file is right.
  const lies = release('gate', 'v1.0', '2026-12-01', `sha256:${'0'.repeat(64)}`);
  sites.set('api.github.com/repos/example/gate/releases', json([lies]));
  assert.ok(!wrong(await run(0)).includes('file.changed stops'));
  sites.set(ZIP, (request, response) => {
    response.writeHead(200, { 'content-length': 100, etag: '"3"' });
    if (request.method === 'HEAD') response.end();
    else response.write('half of it', () => response.destroy());
  });
  assert.deepStrictEqual(
    wrong(await run(24)).filter((each) => each.startsWith('file')),
    [],
  );
});

test('a file that is gone pauses the maker’s address, once it is sure', async () => {
  await run(0);
  sites.delete(ZIP);
  assert.deepStrictEqual(pauses(reportIn(await run(24))), []);
  await run(32);
  assert.deepStrictEqual(pauses(reportIn(await run(40))), [{ place: 'maker', why: 'file.gone' }]);
});

test('a tag that names another commit is told, and the first one it named is not forgotten', async () => {
  await run(0);
  sites.set('github.com/example/gate.git/info/refs', tags(OTHER));
  assert.ok(wrong(await run(24)).includes('tag.moved stops'));
  assert.ok(wrong(await run(48)).includes('tag.moved stops'));
  sites.set('github.com/example/gate.git/info/refs', tags(COMMIT));
  assert.ok(!wrong(await run(72)).includes('tag.moved stops'));
});

test('what is on offer is looked after where the catalog has gone on, and neither pays for the other', async () => {
  const out = packageOf('gate');
  const both = (hours: number) => run(hours, { offered: [out] });
  const paused = async ({ id, revision }: KlangPackage) =>
    pauses(await new Reports(join(root, 'reports')).of(id, revision));
  await both(0);
  // The maker's new file has another name, and the old one is gone.
  const [way] = out.install;
  if (way?.how !== 'ready-made') throw new Error('not ready-made');
  const url = ADDRESS('gate').replace('gate.zip', 'gate-2.zip');
  const next = {
    ...{ ...out, revision: 2 },
    install: [{ ...way, files: way.files.map((each) => ({ ...each, url })) }],
  };
  put(next, true);
  sites.set(
    'github.com/example/gate/releases/download/v1.0/gate-2.zip',
    bytes(Buffer.from('gate'), '"5"'),
  );
  sites.delete(ZIP);
  for (const hours of [24, 32, 40]) await both(hours);
  assert.deepStrictEqual(await paused(out), [{ place: 'maker', why: 'file.gone' }]);
  assert.deepStrictEqual(await paused(next), []);
  // And the other way round.
  online('gate');
  sites.delete('github.com/example/gate/releases/download/v1.0/gate-2.zip');
  for (const hours of [64, 72, 80]) await both(hours);
  assert.deepStrictEqual(await paused(out), []);
  assert.deepStrictEqual(await paused(next), [{ place: 'maker', why: 'file.gone' }]);
  // Once the next one is what is out, nobody looks after the one before.
  const after = await run(88, { offered: [next] });
  assert.deepStrictEqual(
    after.reports.map(({ revision }) => revision),
    [2],
  );
});

for (const [what, moved] of [
  ['ten that break at once pause none, and three do', false],
  ['and so where each had stopped before for what pauses nothing people use', true],
] as const)
  test(`${what}`, async () => {
    const day = moved ? 48 : 24;
    const names = Array.from({ length: 10 }, (_, index) => `g${index}`);
    for (const name of names) {
      put(packageOf(name));
      online(name);
    }
    await run(0);
    if (moved) {
      for (const name of names) sites.set(`github.com/example/${name}.git/info/refs`, tags(OTHER));
      await run(21);
    }
    const swap = (name: string) => {
      sites.set(
        `github.com/example/${name}/releases/download/v1.0/${name}.zip`,
        bytes(Buffer.from('other'), '"2"'),
      );
      sites.set(`api.github.com/repos/example/${name}/releases`, json([]));
    };
    for (const name of names) swap(name);
    const all = await run(day);
    assert.strictEqual(all.held.length, 10);
    assert.deepStrictEqual(all.reports.flatMap(pauses), []);
    // They are told, and held for as long as it is so many.
    assert.strictEqual(all.news.filter((each) => each.includes('file.changed stops')).length, 10);
    assert.strictEqual((await run(day + 8)).held.length, 10);
    for (const name of names.slice(3)) online(name);
    const three = await run(day + 16);
    const makers = three.reports.flatMap(pauses).filter(({ place }) => place === 'maker');
    assert.deepStrictEqual(
      [three.held, makers],
      [[], Array.from({ length: 3 }, () => ({ place: 'maker', why: 'file.changed' }))],
    );
  });

test('the project: archived, renamed, gone, and under another licence', async () => {
  const says = async (over: object | null, weeks = 0) => {
    const is = { full_name: 'example/gate', archived: false, license: { spdx_id: 'MIT' } };
    if (over) sites.set('api.github.com/repos/example/gate', json({ ...is, ...over }));
    else sites.delete('api.github.com/repos/example/gate');
    return wrong(await run(weeks * 168)).filter((each) => /^r/.test(each));
  };
  assert.deepStrictEqual(await says({ archived: true }), ['repository.archived warns']);
  assert.deepStrictEqual(await says({ full_name: 'other/gate' }, 1), ['repository.archived warns']);
  assert.deepStrictEqual(await says({ license: { spdx_id: 'GPL-3.0' } }, 2), [
    'rights.licence stops',
  ]);
  assert.deepStrictEqual(await says({ license: { spdx_id: 'NOASSERTION' } }, 3), [
    'rights.licence warns',
  ]);
  assert.deepStrictEqual(await says({ license: { spdx_id: 'MIT' } }, 4), []);
  // Gone is told once, by one check, when it is sure; what it said of its licence last week stands.
  assert.deepStrictEqual(await says(null, 5), ['repository.archived unsure']);
});

test('once GitHub has had enough nothing more is asked of it, what was known stands, and nothing passes for it', async () => {
  const enough: Serve = (_, response) =>
    void response.writeHead(403, { 'x-ratelimit-remaining': '0' }).end('{}');
  put(packageOf('comp'));
  online('comp');
  for (const name of ['gate', 'comp'])
    for (const path of ['', '/releases'])
      sites.set(`api.github.com/repos/example/${name}${path}`, enough);
  const result = await run(0);
  assert.strictEqual(asked.filter((each) => each.includes('api.github.com')).length, 1);
  for (const name of ['gate', 'comp']) {
    assert.ok(wrong(result, name).includes('repository.archived not-run'));
    assert.ok(wrong(result, name).includes('rights.licence not-run'));
  }
  const [report] = result.reports;
  const back = keepsBack(report ?? null, report?.digest ?? '', at(0)).join('\n');
  assert.ok(back.includes('rights.licence could not be checked'));
  // That nobody knows of a newer release keeps nothing back.
  assert.ok(!back.includes('release.newer'));
  for (const name of ['gate', 'comp']) online(name);
  assert.deepStrictEqual(wrong(await run(8)), ['form.picture warns']);
  for (const name of ['gate', 'comp']) sites.set(`api.github.com/repos/example/${name}`, enough);
  assert.deepStrictEqual(wrong(await run(24 * 9)), ['form.picture warns']);
  // What it said of one licence is no answer about another.
  const gpl = packageOf('gate');
  put({ ...gpl, revision: 2, licence: { ...gpl.licence, plugin: 'GPL-3.0', source: 'GPL-3.0' } });
  assert.ok(wrong(await run(24 * 9 + 1)).includes('rights.licence not-run'));
  put(gpl);
  // Not for ever.
  assert.ok(wrong(await run(24 * 30)).includes('rights.licence not-run'));
});

test('what keeps a package from being published, and what a person may accept of it', async () => {
  const digest = await digestOf(packageOf('gate'));
  const first = reportIn(await run(0));
  assert.deepStrictEqual(keepsBack(null, digest, at(0)), ['it was not validated as it is now']);
  assert.deepStrictEqual(keepsBack(first, '0'.repeat(64), at(0)), [
    'it was not validated as it is now',
  ]);
  only(keepsBack(first, digest, at(0)), 'form.picture warns');
  assert.deepStrictEqual(keepsBack(first, digest, at(24 * 4)), [
    'it was last validated on 2027-01-01',
  ]);
  const part = { ...first, levels: [1, 2, 6], checks: [] };
  assert.deepStrictEqual(keepsBack(part, digest, at(0)), ['level 3 did not run']);
  const yes = { id: 'example/gate', check: 'form.picture', why: 'A test.', by: 'me' };
  held({ accepted: [{ ...yes, until: '2027-01-03' }] });
  assert.deepStrictEqual(keepsBack(reportIn(await run(1)), digest, at(1)), []);
  // Not longer than they said, and never what stops.
  assert.strictEqual(keepsBack(reportIn(await run(24 * 5)), digest, at(24 * 5)).length, 1);
  held({ accepted: [{ ...yes, check: 'file.changed', until: '2028-01-01' }] });
  await assert.rejects(run(24 * 6), says('no check that only warns'));
  held({ accepted: [{ ...yes, until: '2027-02-31' }] });
  await assert.rejects(run(24 * 6), says('is no day'));
  held({});
  sites.set(ZIP, bytes(Buffer.from('other'), '"2"'));
  sites.set('api.github.com/repos/example/gate/releases', json([]));
  const stopped = keepsBack(reportIn(await run(24 * 6)), digest, at(24 * 6));
  assert.ok(stopped.some((each) => each.includes('file.changed stops')));
  // A link that fails for the first time: not news yet, and not published over either.
  online('gate');
  sites.delete(SITE);
  assert.ok(
    keepsBack(reportIn(await run(24 * 7)), digest, at(24 * 7)).some((each) =>
      each.includes('link.gone is tried again'),
    ),
  );
  // Who knows that it is down needn't wait until it is news.
  held({
    accepted: [yes, { ...yes, check: 'link.gone' }].map((each) => ({
      ...each,
      until: '2028-01-01',
    })),
  });
  assert.deepStrictEqual(keepsBack(reportIn(await run(24 * 7 + 1)), digest, at(24 * 7 + 1)), []);
});

test('packages that take each other’s place, repeat each other’s words, or aren’t one', async () => {
  const twin = packageOf('gate');
  put({ ...twin, id: 'example/twin' });
  online('twin');
  const result = await run(0);
  const found = result.reports.find((each) => each.package === 'example/twin')?.checks ?? [];
  const doubled = found.filter((each) => each.check === 'form.duplicate').map(({ about }) => about);
  assert.deepStrictEqual(doubled.map((each) => each?.split(' ')[0]?.split(':')[0]).sort(), [
    ...['VST3', 'bundle', 'file'],
  ]);
  assert.strictEqual(found.filter((each) => each.check === 'form.words').length, 3);
  // One that isn't a package at all says so, and takes nobody with it.
  writeFileSync(join(root, 'feed/publishers/example/twin/1/manifest.json'), '{"id":"../../away"}');
  const broken = await run(1);
  assert.deepStrictEqual(wrong(broken, 'twin'), ['form.schema stops']);
  assert.deepStrictEqual(wrong(broken), ['form.picture warns']);
  assert.strictEqual(existsSync(join(dirname(root), 'away.json')), false);
});

test('a newer release of the same plugin counts; a sibling, a preview and an old line do not', () => {
  const entry = { manifest: { ...packageOf('gate') } };
  const own = {
    ...entry.manifest,
    updates: { repository: 'https://x', tagPrefix: 'gate-', rolling: false },
  };
  const of = (...all: ReturnType<typeof release>[]) =>
    newer({ manifest: own } as Parameters<typeof newer>[0], all)?.tag_name ?? null;
  const next = release('gate', 'gate-2', '2027-01-01', null);
  assert.strictEqual(of(release('gate', 'other-9', '2027-02-01', null)), null);
  assert.strictEqual(of({ ...next, prerelease: true }), null);
  assert.strictEqual(of(release('gate', 'gate-0.9', '2026-01-01', null)), null);
  assert.strictEqual(of(release('gate', 'other-9', '2027-02-01', null), next), 'gate-2');
});

/* What an outside review showed could go wrong, each as it showed it. */

test('a file known to be another stays so while it can’t be had', async () => {
  await run(0);
  sites.set(ZIP, bytes(Buffer.from('other'), '"2"'));
  sites.set('api.github.com/repos/example/gate/releases', json([]));
  await run(24);
  const stopped = [{ place: 'maker', why: 'file.changed' }];
  for (const [index, status] of [403, 503, 404].entries()) {
    sites.set(ZIP, page('Not now', status));
    assert.deepStrictEqual(pauses(reportIn(await run(32 + index * 8))), stopped);
  }
  // However long nobody can say.
  assert.strictEqual(pauses(reportIn(await run(24 * 40)))[0]?.place, 'maker');
});

test('a file that is larger than the package says is another one, and no more of it is read', async () => {
  await run(0);
  sites.set(ZIP, bytes(Buffer.alloc(5_000_000, 1), '"2"'));
  sites.set('api.github.com/repos/example/gate/releases', json([]));
  const result = await run(24);
  assert.ok(wrong(result).includes('file.changed stops'));
  assert.ok(result.news.join().includes(`larger than ${FILE.length} bytes`));
});

test('a file that says it is the same is still compared once a week', async () => {
  await run(0);
  // The same length and mark, and another file.
  sites.set(ZIP, bytes(Buffer.from('etag'), '"1"'));
  sites.set('api.github.com/repos/example/gate/releases', json([]));
  assert.ok(!wrong(await run(24)).includes('file.changed stops'));
  assert.ok(wrong(await run(24 * 8)).includes('file.changed stops'));
});

test('the brake counts what is on offer and what the owner has not paused yet', async () => {
  const names = ['g0', 'g1', 'g2', 'g3', 'g4'];
  for (const name of names) {
    put(packageOf(name));
    online(name);
  }
  const offered = names.map(packageOf);
  await run(0, { offered });
  const swap = (name: string) => {
    sites.set(
      `github.com/example/${name}/releases/download/v1.0/${name}.zip`,
      bytes(Buffer.from('other'), '"2"'),
    );
    sites.set(`api.github.com/repos/example/${name}/releases`, json([]));
  };
  for (const name of names.slice(0, 4)) swap(name);
  // Four that nobody can have yet hold nothing up.
  const next = await run(24, { offered: offered.slice(4) });
  assert.deepStrictEqual(next.held, []);
  rmSync(join(root, 'reports'), { recursive: true });
  for (const name of names) online(name);
  await run(0, { offered });
  for (const name of names.slice(0, 4)) swap(name);
  const four = await run(24, { offered });
  assert.strictEqual(four.held.length, 4);
  assert.ok(four.news[0]?.includes('4 packages broke at once'));
  // They did break. The owner says so, and the next one is paused like any other.
  held({ paused: pausing(names.slice(0, 4), 'It broke.') });
  swap('g4');
  const fifth = await run(48, { offered });
  assert.deepStrictEqual(fifth.held, []);
  const report = fifth.reports.find((each) => each.package === 'example/g4') ?? null;
  assert.deepStrictEqual(pauses(report), [{ place: 'maker', why: 'file.changed' }]);
});

test('pausing the places a package has is enough for the brake', async () => {
  const names = ['g0', 'g1', 'g2', 'g3'];
  for (const name of names) {
    put(packageOf(name));
    online(name);
  }
  await run(0);
  for (const name of names) {
    sites.set(new URL(ADDRESS(name)).href.slice(8), bytes(Buffer.from('other'), '"2"'));
    sites.set(`api.github.com/repos/example/${name}/releases`, json([]));
  }
  assert.strictEqual((await run(24 * 8)).held.length, 4);
  held({ paused: pausing(names, 'Its file is another.') });
  assert.deepStrictEqual((await run(24 * 9)).held, []);
});

test('one project’s trouble is its own: closed by GitHub, or an answer nobody can read', async () => {
  put(packageOf('comp'));
  online('comp');
  sites.set('api.github.com/repos/example/comp', page('Repository access blocked', 403));
  sites.set(
    'api.github.com/repos/example/comp/releases',
    (_, response) => void response.end('[{"tag'),
  );
  const result = await run(0);
  assert.deepStrictEqual(wrong(result), ['form.picture warns']);
  assert.ok(wrong(result, 'comp').includes('repository.archived unsure'));
  assert.ok(wrong(result, 'comp').includes('release.newer not-run'));
});

test('what a project says of its licence now pauses nothing that was approved under another', async () => {
  await run(0);
  sites.set(
    'api.github.com/repos/example/gate',
    json({ full_name: 'example/gate', archived: false, license: { spdx_id: 'GPL-3.0' } }),
  );
  const result = await run(24 * 8);
  assert.ok(wrong(result).includes('rights.licence stops'));
  assert.deepStrictEqual(pausesOf(reportIn(result)), []);
});

test('a newcomer with another’s name is wrong, and the one that is offered is not', async () => {
  put({ ...packageOf('gate'), id: 'example/twin' });
  online('twin');
  const result = await run(0, {
    offered: [packageOf('gate')],
  });
  assert.ok(wrong(result, 'twin').some((each) => each.startsWith('form.duplicate stops')));
  assert.ok(!wrong(result).some((each) => each.startsWith('form.duplicate')));
});

test('a report that somebody wrote for us vouches for nothing', async () => {
  await run(0);
  const path = join(root, 'reports/example/gate/1.json');
  const report = JSON.parse(readFileSync(path, 'utf8'));
  for (const each of report.checks)
    Object.assign(each, { outcome: 'passes', at: '2099-01-01T00:00:00Z' });
  writeFileSync(path, JSON.stringify(report));
  sites.set(ZIP, bytes(Buffer.from('other'), '"2"'));
  sites.set('api.github.com/repos/example/gate/releases', json([]));
  // From another day than any there was, so it is looked at again.
  assert.ok(wrong(await run(1)).includes('file.changed stops'));
  // Nor does one that is right by its form and its time, when somebody is about to sign.
  for (const each of report.checks) each.at = '2027-01-01T05:00:00Z';
  writeFileSync(path, JSON.stringify(report));
  assert.ok(!wrong(await run(2)).includes('file.changed stops'));
  writeFileSync(path, JSON.stringify(report));
  assert.ok(wrong(await run(2, { anew: true })).includes('file.changed stops'));
  writeFileSync(path, '{"format":"klang-report/1"');
  assert.ok(wrong(await run(3)).includes('file.changed stops'));
});

test('a tag that moved stays so while GitHub can’t say, or has no such tag', async () => {
  await run(0);
  const at = 'github.com/example/gate.git/info/refs';
  sites.set(at, tags(OTHER));
  await run(24);
  sites.set(at, page('Oops', 500));
  assert.ok(wrong(await run(32)).includes('tag.moved stops'));
  sites.set(at, (_, response) => void response.end('0000'));
  assert.ok(wrong(await run(40)).includes('tag.moved stops'));
});

test('a tag is held against the files it was seen with: a package made anew starts anew', async () => {
  await run(0);
  sites.set('github.com/example/gate.git/info/refs', tags(OTHER));
  assert.ok(wrong(await run(24)).includes('tag.moved stops'));
  const was = packageOf('gate');
  const [way] = was.install;
  if (way?.how !== 'ready-made') throw new Error('not ready-made');
  const other = Buffer.from('anew');
  sites.set(ZIP, bytes(other, '"9"'));
  sites.set('api.github.com/repos/example/gate/releases', json([]));
  const files = way.files.map((each) => ({ ...each, sha256: sha(other) }));
  put({ ...was, revision: 2, install: [{ ...way, files }] });
  assert.deepStrictEqual(wrong(await run(25)), ['form.picture warns']);
});

test('a package that changed is looked at whole, also where it was not time yet', async () => {
  await run(0);
  const was = packageOf('gate');
  put({ ...was, revision: 2, licence: { ...was.licence, plugin: 'GPL-3.0', source: 'GPL-3.0' } });
  assert.ok(wrong(await run(1)).includes('rights.licence stops'));
});

test('a tag that is remade by design is not asked about', async () => {
  const was = packageOf('gate');
  put({ ...was, updates: was.updates && { ...was.updates, rolling: true } });
  await run(0);
  sites.set('github.com/example/gate.git/info/refs', tags(OTHER));
  assert.deepStrictEqual(wrong(await run(24)), ['form.picture warns']);
});

test('what stops stands until it is refuted; what was right stands for two weeks', async () => {
  const says = (spdx: string) =>
    sites.set(
      'api.github.com/repos/example/gate',
      json({ full_name: 'example/gate', archived: false, license: { spdx_id: spdx } }),
    );
  const silent = () => sites.set('api.github.com/repos/example/gate', page('Oops', 500));
  await run(0);
  silent();
  assert.ok(!wrong(await run(24 * 13)).includes('rights.licence not-run'));
  assert.ok(wrong(await run(24 * 15)).includes('rights.licence not-run'));
  says('GPL-3.0');
  await run(24 * 16);
  silent();
  assert.ok(wrong(await run(24 * 60)).includes('rights.licence stops'));
});

test('nothing new is written down before it was told', async () => {
  const told: string[] = [];
  const failing = run(0, {
    tell: (lines) => {
      told.push(...lines);
      throw new Error('no room');
    },
  });
  await assert.rejects(failing, says('no room'));
  assert.strictEqual(told.length, 1);
  assert.strictEqual(existsSync(join(root, 'reports')), false);
});

test('a token is for one place: not for another host, nor for the same one in the open', async () => {
  const seen: (string | undefined)[] = [];
  const look: Serve = (request, response) => {
    seen.push(request.headers.authorization);
    response.end();
  };
  sites.set('other.example.org/', look);
  sites.set('api.github.com/open', look);
  const ask = async (location: string) => {
    sites.set('api.github.com/asked', to(location));
    await web().ask('https://api.github.com/asked', { headers: { authorization: 'token x' } });
  };
  await ask('https://api.github.com/open');
  await ask('https://other.example.org/');
  await ask('http://api.github.com/open');
  assert.deepStrictEqual(seen, ['token x', undefined, undefined]);
});

test('a token GitHub doesn’t know is dropped, and it is asked without', async () => {
  const name = 'api.github.com/repos/example/gate';
  for (const each of [name, `${name}/releases`]) {
    const right = sites.get(each) as Serve;
    sites.set(each, (request, response) =>
      request.headers.authorization
        ? page('Bad credentials', 401)(request, response)
        : right(request, response),
    );
  }
  assert.deepStrictEqual(wrong(await run(0, { token: 'nobody’s'.replace('’', '') })), [
    'form.picture warns',
  ]);
});

test('one address at home among several is enough to refuse a name, and so is a port', async () => {
  home.set('mixed.example.org', [WORLD, '192.168.1.1']);
  home.set('nowhere.example.org', []);
  for (const url of [
    'https://mixed.example.org/',
    'https://nowhere.example.org/',
    'https://[2606:50c0:8000::153]/',
  ])
    await assert.rejects(web().ask(url), Refused);
  await assert.rejects(web().ask('https://gate.example.org:8443/'), says('it names a port'));
  await assert.rejects(web().ask('file:///etc/hosts'), Refused);
});

test('every answer has an end: in size, in time, and for a host that always keeps us waiting', async () => {
  sites.set(SITE, bytes(Buffer.alloc(1000, 65), '"1"'));
  const cut = await web().ask(`https://${SITE}`, { maxBytes: 10 });
  assert.deepStrictEqual([cut.body.length, cut.whole], [10, false]);
  assert.strictEqual((await web().ask(`https://${SITE}`, { maxBytes: 1000 })).whole, true);
  // As fast as it can, for ever.
  sites.set(SITE, (_, response) => {
    const pour = () => {
      while (!response.destroyed && response.write(Buffer.alloc(65_536, 65)));
    };
    response.on('drain', pour);
    pour();
  });
  assert.strictEqual((await web().ask(`https://${SITE}`)).whole, false);
  // A word now and then, for ever.
  sites.set(SITE, (_, response) => {
    const drip = setInterval(() => response.write('.'), 20);
    response.on('close', () => clearInterval(drip));
  });
  const patient = web({ pageMs: 100 });
  for (let time = 0; time < 3; time += 1)
    await assert.rejects(patient.ask(`https://${SITE}`), (error) => !(error instanceof NotNow));
  await assert.rejects(patient.ask(`https://${SITE}`), NotNow);
  await assert.rejects(web({ runMs: 0 }).ask(`https://${SITE}`), NotNow);
});

test('time in line is nobody’s doing: a redirect behind many others, and a page behind a long download', async () => {
  const slowly =
    (then: Serve, ms: number): Serve =>
    (request, response) =>
      void setTimeout(() => then(request, response), ms);
  sites.set('gate.example.org/page', slowly(page('A page'), 100));
  sites.set('gate.example.org/from', to('https://gate.example.org/page'));
  sites.set('gate.example.org/file', slowly(bytes(FILE, '"1"'), 1000));
  // Each line is longer than a page may take, and a page's own turn leaves a busy Mac most of its time.
  const asking = web({ pageMs: 750 });
  const ask = (path: string) => asking.ask(`https://gate.example.org/${path}`);
  const all = await Promise.all([
    ask('from'),
    asking.digest('https://gate.example.org/file', 1000),
    ...Array.from({ length: 10 }, () => ask('page')),
    ask('from'),
  ]);
  assert.deepStrictEqual(
    all.map((each) => (typeof each === 'string' ? 200 : each.status)),
    all.map(() => 200),
  );
});

test('a page made to be slow to read is read at once', async () => {
  sites.set(SITE, (_, response) => void response.end('<title'.repeat(40_000)));
  const from = performance.now();
  assert.deepStrictEqual(wrong(await run(0)), ['form.picture warns']);
  assert.ok(performance.now() - from < 1500);
});
