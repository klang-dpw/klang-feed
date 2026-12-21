/** Level 1: what can be wrong with a package, and between packages, without asking anyone. */
import { componentKey, type KlangPackage, onDisk } from '@klang-feed/package';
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
  const signed = ({ install }: KlangPackage) =>
    install.flatMap((way) => (way.how === 'ready-made' ? way.signing : []));
  const changed = signed(before).flatMap((was) =>
    was.for.flatMap((each) => {
      const is = signed(manifest).find(
        (one) => one.bundle === was.bundle && one.for.includes(each),
      );
      const falls = is && fallsShort(was, is);
      return falls
        ? [
            {
              ...wrong('signer.changed', `${was.bundle}, ${each}`, signer(is)),
              expected: signer(was),
            },
          ]
        : [];
    }),
  );
  return [...told('id.lost', lost), ...told('signer.changed', changed)];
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
  const pictures = manifest.media.flatMap(({ sha256, width, height, bytes }) => {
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
