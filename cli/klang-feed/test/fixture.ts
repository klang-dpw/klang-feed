/** The host's own test plug-ins (host/test/fixture), as a maker's file and as a package that says of it what is so. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { KlangPackage } from '@klang-feed/package';
import { measure, signingOf } from '@klang-feed/verify';
import { digestOf, ONE } from '../../../packages/package/test/examples.ts';
import { TestHost } from '../src/host.ts';

export const root = join(import.meta.dirname, '../../../host');
export const host = new TestHost(join(root, 'build/klang-test-host'), 20_000);
export const makeFixture = (): void =>
  void execFileSync('/usr/bin/make', ['-s', '-C', root], { stdio: 'pipe' });
/** `bundle`, in the host's folder: `build/Fixture.clap`, or `build/next/Fixture.clap`, the version after it. */
export function fixtureZip(bundle: string, into: string): string {
  execFileSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', join(root, bundle), into]);
  return into;
}
export async function fixturePackage(o: {
  readonly id: string;
  readonly revision: number;
  readonly bundle: string;
  /** The plug-ins of it that the package speaks of. */
  readonly ids: readonly string[];
  readonly zip: string;
}): Promise<KlangPackage> {
  const at = join(root, o.bundle);
  const all = o.ids.map((name) => ({ nativeId: `org.example.${name}`, name, plugin: name }));
  const { bytes, minimumMacos, reportedVersion } = await measure(at);
  const signing = await Promise.all(
    (['arm64', 'x86_64'] as const).map(async (each) => {
      const { level, sealed, team } = await signingOf(at, each);
      return { bundle: 'Fixture.clap', for: [each], level, sealed, team };
    }),
  );
  const zip = readFileSync(o.zip);
  const file = {
    ...{ for: ['arm64', 'x86_64'], archive: 'zip', url: null },
    ...{ bytes: zip.length, sha256: digestOf(zip) },
  };
  return {
    ...{ ...ONE, id: o.id, revision: o.revision, media: [] },
    release: { ...ONE.release, version: `1.${o.revision}.0` },
    contents: {
      plugins: o.ids.map((name) => ({ name, kind: 'effect' })),
      bundles: [
        {
          ...{ name: 'Fixture.clap', format: 'CLAP', bytes, reportedVersion, components: all },
          minimumMacos: minimumMacos ?? '10.13',
        },
      ],
      data: [],
    },
    install: [{ how: 'ready-made', data: [], signing, files: [file], permission: null }],
  } as unknown as KlangPackage;
}
