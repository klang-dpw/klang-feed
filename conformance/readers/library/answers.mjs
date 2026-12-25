// The library's answers (packages/package), as the harness asks for them.
import { answersOf, canonical, readManifest } from '@klang-feed/package';

export async function answer({ manifest, mac, here }) {
  const read = await readManifest(new TextEncoder().encode(canonical(manifest)));
  const { answers, looks } = answersOf(read, mac, here);
  return {
    answers: answers.map(({ kind, tell, says, known }) => ({ kind, tell, says, known })),
    looks,
  };
}
