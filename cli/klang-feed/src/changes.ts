/** What an approval would say yes to, against the one before: everything a person has to have seen (klang-feed approve). */
import type { Policy } from '@klang-feed/feed';
import type { KlangPackage } from '@klang-feed/package';
import type { Made } from './made.ts';
import type { Offer } from './offer.ts';

const list = (values: readonly string[]) => [...new Set(values)].sort().join(', ') || 'none';
/** What matters of a package to somebody who will run it, each as one line of text. */
function sensitive(manifest: KlangPackage): Map<string, string> {
  const ways = manifest.install.flatMap((way) => (way.how === 'ready-made' ? [way] : []));
  const { bundles, plugins, data } = manifest.contents;
  return new Map([
    ['version', manifest.release?.version ?? 'none'],
    ['name', manifest.product.name],
    ['maker', manifest.product.maker],
    ['licence', `${manifest.licence.plugin}${manifest.licence.mustAccept ? ', to accept' : ''}`],
    ['website', manifest.links.website ?? 'none'],
    ['source', manifest.links.source ?? 'none'],
    ['plugins', list(plugins.map(({ name }) => name))],
    ['bundles', list(bundles.map(({ name }) => name))],
    [
      'native IDs',
      list(
        bundles.flatMap(({ format, components }) =>
          components.map(({ nativeId }) => `${format} ${nativeId}`),
        ),
      ),
    ],
    ['folders for its data', list(data.map(({ to }) => to))],
    [
      'signed by',
      list(
        ways.flatMap(({ signing }) => signing.map((each) => each.team ?? `nobody (${each.level})`)),
      ),
    ],
    [
      'ways to install',
      list(
        manifest.install.map((way) => (way.how === 'source' ? `source ${way.commit}` : way.how)),
      ),
    ],
    [
      'files',
      list(
        ways.flatMap(({ files }) =>
          files.map((file) => `${file.sha256.slice(0, 12)} from ${file.url ?? 'this feed'}`),
        ),
      ),
    ],
  ]);
}

export interface Changes {
  readonly lines: readonly string[];
  /** Ids whose offered revision is another than before: what has to be validated anew. */
  readonly changed: readonly string[];
}
export function changesOf(
  offer: Offer,
  before: { readonly policy: Policy; readonly made: readonly Made[] } | null,
): Changes {
  const lines: string[] = [];
  const changed: string[] = [];
  const at = (made: readonly Made[], id: string, revision: number | undefined) =>
    made.find((each) => each.id === id && each.revision === revision);
  const was = before?.policy.packages ?? {};
  for (const [id, now] of Object.entries(offer.policy.packages)) {
    const one = at(offer.made, id, now.offered);
    if (!one) continue;
    const old = was[id];
    const previous = old && at(before?.made ?? [], id, old.offered);
    if (old?.offered !== now.offered) {
      changed.push(id);
      lines.push(
        `${old ? 'changed' : 'new'}: ${id}, revision ${old ? `${old.offered} → ` : ''}${now.offered}`,
      );
      const before_ = previous && sensitive(previous.manifest);
      for (const [what, says] of sensitive(one.manifest)) {
        const said = before_?.get(what);
        if (said === undefined) lines.push(`    ${what}: ${says}`);
        else if (said !== says) lines.push(`  ! ${what}: ${said}`, `        now: ${says}`);
      }
      if (one.served.size) lines.push(`    served by this feed: ${list([...one.served.keys()])}`);
    }
    for (const [what, a, b] of [
      ['still good', list((old?.earlier ?? []).map(String)), list(now.earlier.map(String))],
      ['floor', String(old?.floor ?? 1), String(now.floor)],
      ['installs by itself', says(old?.byItself), says(now.byItself)],
    ] as const)
      if (a !== b) lines.push(`  ${id}, ${what}: ${a} → ${b}`);
  }
  for (const id of Object.keys(was))
    if (!offer.policy.packages[id]) lines.push(`leaves the feed: ${id}`);
  const gone = new Set(before?.policy.withdrawn.map(({ sha256 }) => sha256));
  for (const each of offer.policy.withdrawn)
    if (!gone.has(each.sha256))
      lines.push(`withdrawn for ever: ${each.id ?? ''} ${each.sha256}: ${each.say}`);
  return { lines, changed };
}
const says = (all: Policy['packages'][string]['byItself'] = []) =>
  list(
    all.map((each) => `${each.revision} over ${each.from.join(', ')} on ${each.for.join(', ')}`),
  );
