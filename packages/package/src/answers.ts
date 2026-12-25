/**
 * May this plugin go on this Mac, and what must the person know first (klang-package/1 §8)? The one place that says. It
 * takes a package and a Mac, and what the person was told of the version that is there; it asks no disk and no network.
 * Whoever shows a plugin, installs one or updates it by itself goes by these answers, and has no such rule of its own.
 */
import { canonical } from './canonical.ts';
import type { KlangPackage, ReadManifest } from './manifest.ts';
import { type Architecture, byVersion, type Placing, placingOf } from './placing.ts';
import {
  type Details,
  earlier,
  kindOf,
  leastOf,
  type Tell,
  VOCABULARY,
  type Vocabulary,
  worded,
} from './traits.ts';

export interface Mac {
  readonly processor: Architecture;
  /** "15.7.1". */
  readonly macos: string;
}
/** The version that is on the Mac, as its receipt has it. */
export interface Here {
  /** What the person was told before it came: `told` of its answers. */
  readonly told: readonly string[];
  /** Null: whoever offers it reviews each version for this person, who said yes to how it is signed once. */
  readonly signing:
    | readonly {
        readonly bundle: string;
        readonly level: string;
        /** On which processors; left out: on that of the Mac it is on. */
        readonly for?: readonly Architecture[];
      }[]
    | null;
}

export interface Answer {
  readonly kind: string;
  /** `before-installing`: on the page too, and it takes a yes. `cannot`: nobody can install it on this Mac. */
  readonly tell: Tell | 'cannot';
  /** A sentence or two, for the person. */
  readonly says: string;
  /** What `says` was made of, for whoever has words of its own. */
  readonly details: Details;
  /** What an installer writes down once the person was told of it: the same as long as it is the same trait. */
  readonly told: string;
  /** Of what is told before installing: the person was told already, of the version that is here. */
  readonly known: boolean;
  /** Whose look found it, and in which version; null: the package itself shows it. */
  readonly look: Look | null;
}
/** `by` null: somebody of a kind this reader doesn't know. */
export type Look = Pick<NonNullable<KlangPackage['looked']>[number], 'by' | 'version'>;
export interface Answers {
  /** What can't be first, then what is told before installing, then what the page has. */
  readonly answers: readonly Answer[];
  /** Why it can't be installed here; null: it can. */
  readonly cannot: Answer | null;
  /** What the person has to say yes to, that they haven't yet. With any, it never comes by itself. */
  readonly asks: readonly Answer[];
  /** Who looked for what it does. None: nobody did, which is another answer than that they found nothing. */
  readonly looks: readonly Look[];
}

interface Found {
  readonly kind: string;
  readonly details: Details;
  readonly tell?: Tell;
  readonly what?: string;
  readonly cannot?: boolean;
  readonly known?: boolean;
  readonly look?: Look;
}
/** How a bundle can be signed, the least first. */
const LEVELS: readonly string[] = ['none', 'ad-hoc', 'developer-id', 'notarized'];
const RANK = { cannot: 0, 'before-installing': 1, page: 2 } as const;
const PROCESSORS = ['arm64', 'x86_64'] as const;

/** The first way that places something on such a Mac, whatever macOS that needs: which is said, and not hidden. */
export function firstPlacing(
  { contents, install }: Pick<KlangPackage, 'contents' | 'install'>,
  processor: Architecture,
): Placing | null {
  for (const way of install) {
    const placing = placingOf({ contents }, way, processor, null);
    if (placing) return placing;
  }
  return null;
}

/** `mac` null: whichever, for who asks what is to be known of it anywhere. `here` null: it isn't there yet. */
export function answersOf(
  of: Pick<ReadManifest, 'manifest' | 'needsNewer'>,
  mac: Mac | null,
  here: Here | null = null,
  vocabulary: Vocabulary = VOCABULARY,
): Answers {
  const order = Object.keys(vocabulary.kinds);
  const placeOf = ({ kind }: Answer) => (order.indexOf(kind) + 1 || order.length + 1) - 1;
  const answers = [...derived(of, mac, here), ...looked(of.manifest, vocabulary)]
    .map((found): Answer => {
      const { kind, details, look = null } = found;
      const says = worded(vocabulary, kind, details) ?? found.what ?? kind;
      const told = `${kind} ${canonical(details)}`;
      const least = leastOf(vocabulary, kind, details);
      const tell = found.cannot ? 'cannot' : earlier(found.tell ?? 'page', least);
      const wasTold = !kindOf(vocabulary, kind)?.again && (here?.told.includes(told) ?? false);
      const known = tell === 'before-installing' && (found.known ?? wasTold);
      return { kind, tell, says, details, told, known, look };
    })
    .sort((a, b) => RANK[a.tell] - RANK[b.tell] || placeOf(a) - placeOf(b));
  return {
    answers,
    cannot: answers.find(({ tell }) => tell === 'cannot') ?? null,
    asks: answers.filter(({ tell, known }) => tell === 'before-installing' && !known),
    looks: (of.manifest.looked ?? []).map(({ by, version }) => ({ by, version })),
  };
}

/**
 * What was found, each kind once: as the first of the looks that tell it earliest has it. Where its maker and a reviewer
 * don't agree, the person reads what they are asked about, and never the milder of the two.
 */
function looked({ looked: looks = [] }: KlangPackage, vocabulary: Vocabulary): Found[] {
  const all = looks.flatMap(({ by, version, found }) =>
    found.map((trait) => ({
      ...trait,
      tell: earlier(trait.tell, leastOf(vocabulary, trait.kind, trait.details)),
      look: { by, version },
    })),
  );
  return [...new Set(all.map(({ kind }) => kind))].flatMap((kind) => {
    const its = all.filter((each) => each.kind === kind);
    return its.find(({ tell }) => tell !== 'page') ?? its.slice(0, 1);
  });
}

/** What the rest of the package shows. */
function derived(
  { manifest, needsNewer }: Pick<ReadManifest, 'manifest' | 'needsNewer'>,
  mac: Mac | null,
  here: Here | null,
): Found[] {
  const { contents, licence, release } = manifest;
  const placings = PROCESSORS.flatMap((processor) => {
    const placing = firstPlacing(manifest, processor);
    return placing ? [{ processor, ...placing }] : [];
  });
  const its = mac ? placings.filter(({ processor }) => processor === mac.processor) : placings;
  const found: Found[] = [];
  if (needsNewer) found.push({ kind: 'needs.newer-reader', details: {}, cannot: true });
  else if (!placings.length) found.push({ kind: 'lacks.way', details: {}, cannot: true });

  const [first, second] = placings;
  if (first) {
    const lacks = mac && !its.length;
    found.push({
      kind: 'needs.processor',
      details: { macs: second ? 'both' : first.processor, ...(lacks && { mac: mac.processor }) },
      ...(lacks && { cannot: true }),
    });
  }
  const bundles = its.length ? its.flatMap((each) => each.bundles) : contents.bundles;
  const macos = bundles
    .map(({ minimumMacos }) => minimumMacos)
    .sort(byVersion)
    .at(-1);
  if (macos !== undefined) {
    const lacks = mac && first && byVersion(macos, mac.macos) > 0;
    found.push({
      kind: 'needs.macos',
      details: { macos, ...(lacks && { has: mac.macos }) },
      ...(lacks && { cannot: true }),
    });
  }
  if (licence.mustAccept)
    // A yes is asked only to what the person can read first.
    found.push(
      licence.texts.length
        ? { kind: 'asks.licence', details: { texts: licence.texts } }
        : { kind: 'needs.licence-text', details: {}, cannot: true },
    );
  if (here && release?.askFirst)
    found.push({ kind: 'asks.first', details: { why: release.askFirst }, what: release.askFirst });
  const formats = [...new Set(bundles.map(({ format }) => format))];
  if (formats.length)
    found.push({ kind: 'comes-as.formats', details: { formats: formats.join(', ') } });
  if (its.length) found.push(signed(its, here), space(its, contents.data));
  return found;
}

/** How well it is signed: as the least of its bundles. Told once, and again where one comes that is signed less well. */
function signed(its: readonly (Placing & { processor: Architecture })[], here: Here | null): Found {
  const all = its.flatMap(({ way, processor }) =>
    way.signing
      .filter((each) => each.for.includes(processor))
      .map(({ bundle, level }) => ({ bundle, level, processor })),
  );
  const rank = ({ level }: { readonly level: string }) => LEVELS.indexOf(level);
  const least = all.reduce((a, b) => (rank(b) < rank(a) ? b : a));
  const news = all.filter((each) => {
    if (each.level === 'notarized' || here?.signing === null) return false;
    const was = here?.signing.find(
      (one) => one.bundle === each.bundle && (one.for?.includes(each.processor) ?? true),
    );
    return !was || rank(was) < 0 || rank(was) > rank(each);
  });
  return {
    kind: 'signed.how',
    details: { level: least.level, bundles: [...new Set(news.map(({ bundle }) => bundle))] },
    known: !news.length,
  };
}

/** What such a Mac downloads and has afterwards; of several kinds of Mac, the most. */
function space(its: readonly Placing[], data: KlangPackage['contents']['data']): Found {
  const total = (all: readonly { readonly bytes?: number | undefined }[]) =>
    all.reduce((sum, { bytes = 0 }) => sum + bytes, 0);
  return {
    kind: 'takes.space',
    details: {
      download: Math.max(...its.map(({ files }) => total(files))),
      installed: Math.max(...its.map(({ bundles }) => total(bundles))) + total(data),
    },
  };
}

/** The notes that no trait says already: a caution stands among them for readers that know no traits. */
export const notesBeside = ({ product, looked = [] }: KlangPackage): string[] => {
  const said = new Set(looked.flatMap(({ found }) => found.map(({ what }) => what)));
  return product.notes.filter((note) => !said.has(note));
};
