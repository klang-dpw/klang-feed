// Klang's package reader (@klang/registry/package, the authority until packages/package in F3), as a conformance
// reader. KLANG_REPO points at a checkout of Klang's repository.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const repo = process.env.KLANG_REPO ?? '/Users/olofdahlbom/git/plugit';
const pkg = await import(pathToFileURL(join(repo, 'packages/klang-registry/src/package/index.ts')).href);
const { SUMS } = await import(pathToFileURL(join(repo, 'packages/klang-registry/src/package/node.ts')).href);

export async function read(bytes) {
  const source = { size: bytes.length, read: async (offset, length) => new Uint8Array(bytes.subarray(offset, offset + length)) };
  try {
    const opened = await pkg.openPackage(source, SUMS);
    // A carried file is checked as it is read: read it all.
    for (const carried of opened.carried) for await (const _ of carried.parts());
    return { ok: true, digest: opened.digest, left: opened.left.map(({ what, word }) => `${what}:${word}`) };
  } catch (error) {
    return { refused: error?.reason ?? `unexpected: ${error?.message}` };
  }
}
