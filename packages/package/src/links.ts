/** Where a package sends people: every page and video that it names. */
import type { KlangPackage } from './manifest.ts';

export const pagesOf = ({ links, licence }: Pick<KlangPackage, 'links' | 'licence'>): string[] => [
  ...new Set(
    [
      ...[links.website, links.manual, links.source, ...licence.texts],
      ...(links.videos ?? []).map(({ url }) => url),
      ...(links.support ?? []),
    ].filter((each) => each !== null),
  ),
];
