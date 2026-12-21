import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { ONE } from '../../../packages/package/test/examples.ts';
import { writePage, writePages, wrongInOpen } from '../src/open.ts';
import { listPage, pluginPage } from '../src/pages.ts';
import { Studio } from './studio.ts';

const WHO = {
  ...{ format: 'klang-publisher/1', name: 'Acme', curates: false, website: null, contact: null },
  ...{ accounts: ['acme-dev'], teams: ['ABCDE12345'], domain: null },
};
/** A feed others send packages to, with one of Acme's. */
async function opened(): Promise<Studio> {
  const studio = new Studio();
  await studio.begin();
  const path = join(studio.folder.path, 'feed/feed.json');
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, 'utf8')), open: true }));
  await studio.add('acme/gate', 1);
  writeFileSync(join(studio.folder.path, 'publishers/acme/publisher.json'), JSON.stringify(WHO));
  fetched(studio, 1);
  await writePages(studio.folder);
  return studio;
}
/** Its file lies at an address, and not in the folder. */
function fetched(studio: Studio, revision: number): void {
  const path = join(studio.folder.folderOf('acme/gate', revision), 'hosted.json');
  const text = readFileSync(path, 'utf8');
  writeFileSync(path, text.replace('"from": null', '"from": "https://acme.example/gate.zip"'));
}
const without = (text: string) => ({ manifest: { ...ONE, ...JSON.parse(text) } as KlangPackage });

describe('a feed that others send packages to', () => {
  test('is right as the tool leaves it, and its pages follow each revision', async () => {
    using studio = await opened();
    const { folder } = studio;
    assert.deepStrictEqual(await wrongInOpen(folder), []);
    assert.match(
      readFileSync(join(folder.path, 'publishers/README.md'), 'utf8'),
      /acme\/gate\/1\//,
    );
    await studio.add('acme/gate', 2);
    assert.match((await wrongInOpen(folder)).join(), /doesn’t say where publishing takes/);
    fetched(studio, 2);
    assert.match(
      (await wrongInOpen(folder)).join(),
      /acme\/gate: .* is not what its manifest says/,
    );
    await writePage(folder, 'acme/gate');
    assert.deepStrictEqual(await wrongInOpen(folder), []);
    assert.match((await folder.page('acme/gate')) ?? '', /revision 2/);
  });

  test('says who is not named, and whose signature is another’s', async () => {
    using studio = await opened();
    const path = join(studio.folder.path, 'publishers/acme/publisher.json');
    const wrong = async (who: object | null) => {
      if (who) writeFileSync(path, JSON.stringify({ ...WHO, ...who }));
      else unlinkSync(path);
      return (await wrongInOpen(studio.folder)).join('\n');
    };
    assert.match(
      await wrong({ teams: ['ZZZZZ99999'] }),
      /signed by the team ABCDE12345, which isn’t/,
    );
    assert.strictEqual(await wrong({ curates: true, teams: [] }), '');
    assert.match(await wrong({ curates: true }), /has no teams of its own/);
    assert.match(await wrong({ accounts: ['-acme'] }), /no name on GitHub/);
    assert.match(await wrong({ contact: 'http://acme.example' }), /no https or mailto/);
    assert.match(await wrong({ domain: { name: 'acme', since: '2027-01-01' } }), /no domain/);
    assert.match(await wrong({ acounts: [] }), /acme\/gate: .*acounts/);
    assert.match(await wrong(null), /nobody says who acme is/);
  });

  test('has nothing among its packages that is no part of one', async () => {
    using studio = await opened();
    const top = join(studio.folder.path, 'publishers/acme');
    const strays: [string, (path: string) => void][] = [
      ['gate/1/notes.txt', (path) => writeFileSync(path, 'x')],
      ['gate/1/media/a.png', (path) => writeFileSync(path, 'x')],
      ['install.sh', (path) => writeFileSync(path, 'x')],
      ['gate/README.link', (path) => symlinkSync('/etc/hosts', path)],
      ['echo/publisher.json', (path) => writeFileSync(path, '{}')],
    ];
    mkdirSync(join(top, 'echo'));
    for (const [name, make] of strays) {
      make(join(top, name));
      assert.deepStrictEqual(await wrongInOpen(studio.folder), [
        `publishers/acme/${name} is no part of a package`,
      ]);
      rmSync(join(top, name));
    }
    writeFileSync(join(top, '.DS_Store'), '');
    assert.deepStrictEqual(await wrongInOpen(studio.folder), []);
  });

  test('may be filled before it has keys, and begins with what it says', async () => {
    using studio = await opened();
    const { folder } = studio;
    rmSync(join(folder.path, 'feed/root'), { recursive: true });
    assert.deepStrictEqual(await folder.approvals(), []);
    await assert.rejects(folder.roots(), /has no keys yet/);
    await assert.rejects(folder.mayBegin({ bits: 4 }), /“bits” is 3/);
    await folder.decide((was) => ({ ...was, floors: { 'acme/gate': 1 } }));
    const again = new Studio();
    try {
      await again.begin();
      await folder.begin({}, (await again.folder.roots())[0] as Uint8Array);
    } finally {
      again[Symbol.dispose]();
    }
    assert.strictEqual((await folder.roots()).length, 1);
    assert.strictEqual((await folder.settings()).open, true);
    assert.deepStrictEqual((await folder.decisions()).floors, { 'acme/gate': 1 });
    await assert.rejects(folder.mayBegin({}), /already/);
    // One that was signed for has begun, whatever is gone from it since.
    await studio.approve().catch(() => undefined);
    mkdirSync(join(folder.path, 'feed/approvals/1'), { recursive: true });
    rmSync(join(folder.path, 'feed/root'), { recursive: true });
    await assert.rejects(folder.mayBegin({}), /already/);
    await assert.rejects(folder.approvals(), /has no keys yet/);
    assert.ok(existsSync(folder.path));
  });
});

test('a page shows what a maker wrote as text, and never as a link or a picture of theirs', () => {
  const evil =
    '![x](https://evil.example/a) [here](https://evil.example) | `code` *b* _i_ &lt;b&gt;';
  const { manifest } = without(
    JSON.stringify({
      product: {
        ...ONE.product,
        ...{ name: '# Gate | [x](y)', tagline: evil, features: [evil], notes: [evil] },
        description: `# A heading\n\n- a list\n1. one\n===\n${evil}`,
      },
    }),
  );
  const page = pluginPage({ manifest, pictures: new Map() });
  const list = listPage([{ manifest, pictures: new Map() }]);
  for (const one of [page, list]) {
    assert.doesNotMatch(one, /(?<!\\)\]\(https:\/\/evil/);
    assert.doesNotMatch(one, /(?<!\\)`code/);
  }
  assert.match(page, /^\\# A heading$/m);
  assert.match(page, /^\\- a list$/m);
  assert.match(page, /^1\\\. one$/m);
  assert.match(page, /^\\===$/m);
  // One row, and as many cells as its head has.
  const row = list.split('\n').find((line) => line.includes('Gate')) ?? '';
  assert.strictEqual(row.split(/(?<!\\)\|/).length, 8);
});
