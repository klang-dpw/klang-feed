// Makes the bundle-digest vectors: a tree, the lines it hashes (to debug a reader by), and the digest.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, lines } from '../readers/reference/bundle.mjs';
import { plant } from './trees.mjs';

const OUT = join(import.meta.dirname, '..', 'vectors', 'bundle-digest');
const base = {
  'Contents/Info.plist': { file: '<plist/>' },
  'Contents/MacOS/Example Gate': { file: 'machine code', x: true },
  'Contents/Resources/en.lproj/Strings.txt': { file: 'Hello' },
};
const vectors = {
  plain: ['A bundle of a plist, an executable and a resource', base],
  'finder-and-ticket': [
    '.DS_Store anywhere and Contents/CodeResources are left out: the same digest as plain',
    {
      ...base,
      '.DS_Store': { file: 'finder' },
      'Contents/Resources/.DS_Store': { file: 'finder' },
      'Contents/CodeResources': { file: 'a stapled ticket' },
    },
  ],
  'finder-names': [
    'A folder and a link of the name .DS_Store count: Finder makes a file',
    {
      ...base,
      '.DS_Store': { link: 'Contents' },
      'Contents/.DS_Store/hidden': { file: 'code' },
    },
  ],
  'deeper-code-resources': [
    'A CodeResources file deeper than Contents/ counts',
    { ...base, 'Contents/Resources/CodeResources': { file: 'not a ticket' } },
  ],
  'executable-bit': [
    'The only mode that counts is whether any execute bit is set',
    { ...base, 'Contents/Resources/en.lproj/Strings.txt': { file: 'Hello', x: true } },
  ],
  link: [
    'A symbolic link counts by what it holds',
    { ...base, 'Contents/Frameworks/Current': { link: '../MacOS/Example Gate' } },
  ],
  'empty-folder': ['An empty folder counts', { ...base, 'Contents/PlugIns': { folder: true } }],
  'folder-code-resources': [
    'A folder at Contents/CodeResources is no ticket, and counts',
    { ...base, 'Contents/CodeResources/x': { file: '1' } },
  ],
  'decomposed-name': [
    'Names count in NFC: a name written in NFD gives the digest of its composed form',
    { ...base, 'Contents/Resources/Ga\u0308te.txt': { file: '1' } },
  ],
  'beyond-the-basic-plane': [
    'UTF-16 code units, not code points: U+1F600 comes before U+FB01',
    {
      ...base,
      'Contents/Resources/\ufb01.txt': { file: '1' },
      'Contents/Resources/\u{1f600}.txt': { file: '2' },
    },
  ],
  order: [
    'Names sort by UTF-16 code units: capitals before small letters, digits before both',
    {
      ...base,
      'Contents/Resources/b': { file: '1' },
      'Contents/Resources/B': { file: '2' },
      'Contents/Resources/9': { file: '3' },
      'Contents/Resources/é': { file: '4' },
    },
  ],
};
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const [name, [says, tree]] of Object.entries(vectors)) {
  const at = mkdtempSync(join(tmpdir(), 'klang-bundle-'));
  const folder = plant(at, tree);
  const v = {
    says,
    tree,
    lines: lines(folder).split('\n').filter(Boolean),
    digest: await digest(folder),
  };
  rmSync(at, { recursive: true, force: true });
  writeFileSync(join(OUT, `${name}.json`), `${JSON.stringify(v, null, 2)}\n`);
}
console.log(`bundle-digest vectors made: ${Object.keys(vectors).length}`);
