/** What a package places on one kind of Mac: one answer, for whoever installs it and whoever checks that afterwards. */
import type { KlangPackage, ReadyMade } from './manifest.ts';

export type PackageFile = ReadyMade['files'][number];
export type PackageBundle = KlangPackage['contents']['bundles'][number];
/** What kind of Mac a file is for. */
export type Architecture = PackageFile['for'][number];
export interface Placing {
  readonly way: ReadyMade;
  /** Usually one; several where a maker splits the formats. */
  readonly files: readonly PackageFile[];
  readonly bundles: readonly PackageBundle[];
}

/**
 * What a way places here, and from which files; null where it has nothing for this Mac. `macos`: its version, as a
 * bundle that needs a newer one is not placed; null: whichever, for who asks what a way could have placed.
 */
export function placingOf(
  { contents }: Pick<KlangPackage, 'contents'>,
  way: KlangPackage['install'][number],
  architecture: Architecture,
  macos: string | null,
): Placing | null {
  if (way.how !== 'ready-made') return null;
  const files = way.files.filter((each) => each.for.includes(architecture));
  const bundles = contents.bundles.filter(
    ({ format, minimumMacos }) =>
      (way.gives?.includes(format) ?? true) &&
      (macos === null || byVersion(minimumMacos, macos) <= 0),
  );
  return files.length && bundles.length ? { way, files, bundles } : null;
}

/** Where macOS has plug-ins of each format, below `Library/Audio/Plug-Ins`. */
const FOLDER = { AU: 'Components', VST3: 'VST3', CLAP: 'CLAP' } as const;
/** Where a bundle goes below that folder. */
export const bundlePlace = ({ format, name }: PackageBundle): string => `${FOLDER[format]}/${name}`;

/** Two versions of macOS, the older first. */
export function byVersion(a: string, b: string): number {
  const [left, right] = [a, b].map((each) => each.split('.').map(Number)) as [number[], number[]];
  for (let index = 0; index < 3; index += 1) {
    const by = (left[index] ?? 0) - (right[index] ?? 0);
    if (by) return by;
  }
  return 0;
}
