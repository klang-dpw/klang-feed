// Whether the committed vectors are what the makers here give: makes them all again, and compares. A signature is
// another each time, and with it every digest above it, so of a feed its steps are compared, and the readers are then
// asked about the new ones (`npm run conformance`). For CI: it leaves the new ones in place of the old.
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const VECTORS = join(import.meta.dirname, '..', 'vectors');
const before = mkdtempSync(join(tmpdir(), 'klang-vectors-'));
cpSync(VECTORS, before, { recursive: true });
await import('./all.mjs');
/** Every file by its path; a feed's states only by their folders. */
const filesIn = (top) =>
  readdirSync(top, { recursive: true, withFileTypes: true })
    .filter((each) => each.isFile())
    .map((each) => join(each.parentPath, each.name).slice(top.length + 1))
    .filter((path) => !path.startsWith('feed/') || path.endsWith('/vector.json'))
    .sort();
const steps = (text) => text.replaceAll(/"signed": "[0-9a-f]{64}"/g, '"signed": "…"');
const [was, is] = [filesIn(before), filesIn(VECTORS)];
const other = [...new Set([...was, ...is])].filter((path) => {
  if (!was.includes(path) || !is.includes(path)) return true;
  const [a, b] = [before, VECTORS].map((top) => readFileSync(join(top, path)));
  return path.startsWith('feed/') ? steps(a.toString()) !== steps(b.toString()) : !a.equals(b);
});
rmSync(before, { recursive: true, force: true });
for (const path of other) console.log(`not what its maker gives: ${path}`);
console.log(`${is.length} vectors made again, ${other.length} of them another`);
process.exitCode = other.length ? 1 : 0;
