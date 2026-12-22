/** Level 1: what can be wrong with a package, and between packages, without asking anyone. */
import { componentKey, type KlangPackage, onDisk, picturesOf } from '@klang-feed/package';
import { fallsShort } from '@klang-feed/verify';
import type { Made } from '../made.ts';
import type { Look } from './report.ts';

/** Smaller than this a window can't be read on a page. */
const [WIDE, HIGH] = [640, 360];
/**
 * A picture of one colour, or of nothing, packs to almost nothing: 0.001 bytes a pixel, where the emptiest window of a
 * plugin takes some 0.01. So its size tells, without decoding it.
 */
const BYTES_PER_PIXEL = 0.004;

const right = (check: Look['check'], about: string | null = null): Look => ({
  ...{ check, about, saw: 'right' },
});
const wrong = (check: Look['check'], about: string | null, found: string): Look => ({
  ...{ check, about, saw: 'wrong', found },
});
/** What was found wrong, or that nothing was. */
const told = (check: Look['check'], all: readonly Look[]): readonly Look[] =>
  all.length ? all : [right(check)];
const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * What only one package may have, each with who has it already. What is offered was there first: one that nobody approved
 * yet can take nothing from it, and only the newcomer is wrong.
 */
export function owners(entries: readonly Made[], offered: ReadonlyMap<string, unknown>) {
  const owner = new Map<string, string[]>();
  const claims = ({ manifest }: Made): string[] => [
    ...manifest.contents.bundles.flatMap((bundle) => [
      `bundle ${onDisk(bundle.name)}`,
      ...bundle.components.map(({ nativeId }) => componentKey(bundle.format, nativeId)),
    ]),
    ...manifest.install.flatMap((way) =>
      way.how === 'ready-made' ? way.files.map(({ sha256 }) => `file ${sha256}`) : [],
    ),
    // Two plugins with one folder of files would take each other's away.
    ...manifest.contents.data.map(({ to }) => `data folder ${onDisk(to)}`),
    ...(['tagline', 'summary', 'description'] as const).map(
      (each) => `${each} ${manifest.product[each].trim().toLowerCase()}`,
    ),
  ];
  for (const entry of entries)
    for (const each of claims(entry))
      owner.set(each, [...(owner.get(each) ?? []), entry.manifest.id]);
  return (entry: Made): { what: string; of: string }[] =>
    claims(entry).flatMap((what) =>
      (owner.get(what) ?? [])
        .filter((id) => id !== entry.manifest.id)
        .filter((id) => offered.has(id) || !offered.has(entry.manifest.id))
        .map((of) => ({ what, of })),
    );
}

const TEXTS = /^(?:tagline|summary|description) /;
function wordsOf({ manifest }: Made, others: ReturnType<ReturnType<typeof owners>>): Look[] {
  const { product } = manifest;
  const bad = (field: string, found: string) => wrong('form.words', `product.${field}`, found);
  const found = others
    .filter(({ what }) => TEXTS.test(what))
    .map(({ what, of }) => bad(what.split(' ')[0] ?? '', `the same as ${of}’s`));
  for (const field of ['tagline', 'summary', 'description'] as const) {
    const text = product[field].trim();
    if (/lorem ipsum|\bTODO\b|\bTBD\b/i.test(text)) found.push(bad(field, 'a placeholder'));
    else if (!/[.!?][)”’"]?$/.test(text) || /\.{3}$/.test(text))
      found.push(bad(field, `it ends in the middle: “…${text.slice(-30)}”`));
  }
  const plain = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  if (plain(product.summary).startsWith(plain(product.tagline)))
    found.push(bad('summary', 'it repeats the tagline'));
  return found;
}

/** One that can't be read or packed: nothing else can be asked of it. */
export const unshaped = (error: unknown): Look => wrong('form.schema', null, words(error));

type Signing = Extract<KlangPackage['install'][number], { how: 'ready-made' }>['signing'][number];
/** What somebody who has the revision before would lose, or should be told of: by what both say, which others measure. */
function against({ manifest }: Made, before: KlangPackage | null): Look[] {
  if (!before) return [];
  const idsOf = ({ contents }: KlangPackage) =>
    new Map(
      contents.bundles.flatMap(({ format, components }) =>
        components.map(({ nativeId, name }) => [componentKey(format, nativeId), name] as const),
      ),
    );
  const now = idsOf(manifest);
  const lost = [...idsOf(before)]
    .filter(([id]) => !now.has(id))
    .map(([id, name]) =>
      wrong('id.lost', id, `${name} is gone: projects that use it will miss it`),
    );
  return [...told('id.lost', lost), ...told('signer.changed', signedOtherwise(before, manifest))];
}
/**
 * Plug-ins that somebody else signs now, or less well: by their native IDs, as a bundle may be called otherwise, in every
 * way to install them. Where nobody signed them before, whoever does now is new too.
 */
function signedOtherwise(before: KlangPackage, now: KlangPackage): Look[] {
  const signersOf = ({ contents, install }: KlangPackage) => {
    const all = install.flatMap((way) => (way.how === 'ready-made' ? way.signing : []));
    return contents.bundles.flatMap(({ name, format, components }) =>
      components.flatMap(({ nativeId }) =>
        all
          .filter(({ bundle }) => bundle === name)
          .map((signing) => ({ key: componentKey(format, nativeId), name, signing })),
      ),
    );
  };
  const were = Map.groupBy(signersOf(before), ({ key }) => key);
  const found = new Map<string, Look>();
  for (const { key, name, signing } of signersOf(now)) {
    const had = (were.get(key) ?? []).map((one) => one.signing);
    // One that is new has nobody to be compared with.
    if (!had.length) continue;
    const alike = had.filter((was) => was.for.some((each) => signing.for.includes(each)));
    const those = alike.length ? alike : had;
    const isSame = those.some(({ team }) => team === signing.team);
    if (isSame && !those.some((was) => was.team === signing.team && fallsShort(was, signing)))
      continue;
    const about = `${name}, ${signing.for.join(' and ')}`;
    const [was] = those as [Signing];
    found.set(about, {
      ...wrong('signer.changed', about, signer(signing)),
      expected: signer(was),
    });
  }
  return [...found.values()];
}
const signer = ({ level, team }: Signing) => `${level}${team ? `, team ${team}` : ''}`;

/** `before`: what people may have of it now, or the revision before. */
export function form(
  entry: Made,
  others: ReturnType<typeof owners>,
  before: KlangPackage | null,
): Look[] {
  const { manifest } = entry;
  const shared = others(entry);
  const doubled = shared
    .filter(({ what }) => !TEXTS.test(what))
    .map(({ what, of }) => wrong('form.duplicate', what, `also in ${of}`));
  const pictures = picturesOf(manifest).flatMap(({ sha256, width, height, bytes }) => {
    const about = `media ${sha256.slice(0, 12)}`;
    if (width < WIDE || height < HIGH)
      return [wrong('form.picture', about, `${width} by ${height} is too small to read`)];
    if (bytes / (width * height) < BYTES_PER_PIXEL)
      return [wrong('form.picture', about, 'it looks empty, or of one colour')];
    return [];
  });
  return [
    // It was read, and packed with the pictures it names, or it would not be here.
    ...[right('form.schema'), right('form.digest')],
    ...told('form.duplicate', doubled),
    ...told('form.words', wordsOf(entry, shared)),
    ...told('form.picture', pictures),
    ...against(entry, before),
  ];
}
