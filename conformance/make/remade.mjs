// Whether the committed vectors are what the makers here give: makes them all again, and compares. A feed's keys are
// new each time, and with them every signature and every digest above it, so of a feed everything but those is compared,
// and the readers are then asked about the new ones (`npm run conformance`). For CI: it leaves the new ones in place of
// the old.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VECTORS = join(import.meta.dirname, '..', 'vectors');
const before = mkdtempSync(join(tmpdir(), 'klang-vectors-'));
cpSync(VECTORS, before, { recursive: true });
await import('./all.mjs');
/** What a key makes another each time: digests, keys, signatures, and how long a signature came out. */
const unsigned = (text) =>
  text
    .replaceAll(/[0-9a-f]{64,}/g, '…')
    .replaceAll(/-----BEGIN PUBLIC KEY-----[^-]*-----END PUBLIC KEY-----/g, '…')
    .replaceAll(/"length": ?\d+/g, '"length":…');
/** Every vector by its folder, and what is in it: each file by its path and what it holds. */
const vectorsIn = (top) => {
  const all = new Map();
  for (const each of readdirSync(top, { recursive: true, withFileTypes: true })) {
    if (!each.isFile()) continue;
    const at = join(each.parentPath, each.name);
    const path = at.slice(top.length + 1);
    const vector = path.split('/').slice(0, 2).join('/');
    const bytes = readFileSync(at);
    const says = path.startsWith('feed/')
      ? `${unsigned(path)} ${unsigned(bytes.toString('latin1'))}`
      : `${path} ${bytes.toString('latin1')}`;
    all.set(vector, [...(all.get(vector) ?? []), says]);
  }
  return new Map([...all].map(([name, files]) => [name, files.sort().join('\n')]));
};
const [was, is] = [vectorsIn(before), vectorsIn(VECTORS)];
const other = [...new Set([...was.keys(), ...is.keys()])].filter(
  (name) => was.get(name) !== is.get(name),
);
rmSync(before, { recursive: true, force: true });
for (const name of other) console.log(`not what its maker gives: ${name}`);
console.log(`${is.size} vectors made again, ${other.length} of them another`);
process.exitCode = other.length ? 1 : 0;
