// The library of packages/package, as the harness asks it.
import { inMemory, openPackage, PackageProblem, SUMS } from '@klang-feed/package';

export async function read(bytes) {
  try {
    const opened = await openPackage(inMemory(new Uint8Array(bytes)), SUMS);
    // A carried file is checked as it is read: read it all.
    for (const carried of opened.carried) for await (const _ of carried.parts());
    return {
      ok: true,
      digest: opened.digest,
      left: opened.left.map(({ what, word }) => `${what}:${word}`),
    };
  } catch (error) {
    if (error instanceof PackageProblem) return { refused: error.reason };
    throw error;
  }
}
