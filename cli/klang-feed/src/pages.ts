/**
 * What people read of a feed's packages where its folder is browsed: a page for each plugin, and the list of them all.
 * Made from the manifests alone, so a page says what is offered and nobody writes it by hand. What a maker wrote is
 * shown as the text it is: no link, picture or heading of theirs is one here.
 */
import { basename } from 'node:path';
import {
  answersOf,
  bundlePlace,
  examplesOf,
  type KlangPackage,
  notesBeside,
  type PackageBundle,
  type PackageFile,
  picturesOf,
  type ReadyMade,
} from '@klang-feed/package';
import type { Publisher } from './documents.ts';

/** A revision, with the name of each file in its `media` folder, by its digest. */
export interface Shown {
  /** Why nobody may have it any more; null: they may. */
  readonly withdrawn: string | null;
  readonly manifest: KlangPackage;
  readonly names: ReadonlyMap<string, string>;
  /** Who answers for it, where the feed says so. */
  readonly publisher: Publisher | null;
  /** Where the feed is kept, and people can say something. */
  readonly repository: string | null;
}
type Signing = ReadyMade['signing'][number];

const MADE = '<!-- Made by “klang-feed pages” from the manifests. Change those, never this. -->';
const LEVEL: Record<Signing['level'], string> = {
  notarized: 'Signed and notarized',
  'developer-id': 'Signed by its developer, not notarized',
  'ad-hoc': 'By no developer (ad-hoc)',
  none: 'Not signed',
};
const CHIP = { arm64: 'Apple silicon', x86_64: 'Intel' } as const;
const ORIGIN = {
  human: 'A person',
  'ai-assisted': 'An AI, and a person who answers for it',
  unknown: 'Nobody says',
} as const;
const LOOKER = { maker: 'Its maker', reviewer: 'A reviewer', measured: 'A Mac' } as const;
const KIND = { effect: 'Effect', instrument: 'Instrument', midi: 'MIDI' } as const;

/** Their words, as text: what would be Markdown, HTML, a formula or an address to click in them is none here. */
export const text = (said: string) =>
  said
    .replace(/[\\`*_[\]|~$]|&(?=#?\w+;)|:(?=\/\/)|(?<=www)\./gi, '\\$&')
    // GitHub looks for these in the finished text, where no escape is left: a space without width parts them.
    .replace(/@(?=\w)/g, '@\u200b')
    // An issue, here or in another project, and a commit: it would be told of there.
    .replace(/#(?=\d)/g, '#\u200b')
    .replace(/\bGH-(?=\d)/gi, '$&\u200b')
    .replace(/\b[0-9a-f](?=[0-9a-f]{6,63}\b)(?=[0-9a-f]*\d)/gi, '$&\u200b')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/^(\s*)([-+=#]|\d+(?=[.)](?:\s|$)))/gm, (_, space, mark) =>
      /\d/.test(mark) ? `${space}${mark}\\` : `${space}\\${mark}`,
    );
export const code = (said: string) => `\`${said.replace(/[`\n]/g, '’').replaceAll('|', '¦')}\``;
const link = (said: string, to: string) => `[${text(said)}](<${to.replaceAll('|', '%7C')}>)`;
const linked = (to: string) => link(to.replace(/^https:\/\//, ''), to);
const row = (cells: readonly string[]) => `| ${cells.join(' | ')} |`;
const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [head, head.map(() => '---'), ...rows].map(row).join('\n');
const macs = (of: readonly PackageFile['for'][number][]) =>
  of.map((each) => CHIP[each]).join(' and ');
const size = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} kB`
    : `${Math.round(bytes / 1e6)} MB`;
const each = <T>(all: readonly T[]) => [...new Set(all)];

/** How a bundle is signed, said once where both kinds of Mac are alike. */
function signingOf(bundle: string, signing: readonly Signing[]): string {
  const its = signing.filter((one) => one.bundle === bundle);
  const words = ({ level, sealed, team }: Signing) =>
    `${LEVEL[level]}${sealed || level === 'none' ? '' : ', its code alone'}${team ? `, team ${code(team)}` : ''}`;
  if (each(its.map(words)).length > 1)
    return its.map((one) => `${macs(one.for)}: ${words(one)}`).join('<br>');
  return its[0] ? words(its[0]) : 'Not said';
}
const typeOf = ({ contents, product }: KlangPackage) => {
  const kinds = each(contents.plugins.map(({ kind }) => (kind ? KIND[kind] : 'Plugin')));
  const rest = product.categories.filter((one) => !kinds.some((kind) => kind === one));
  return [kinds.join(', '), ...(rest.length ? [text(rest.join(', '))] : [])].join(': ');
};
const formatsOf = (bundles: readonly PackageBundle[]) => each(bundles.map(({ format }) => format));

function licenceOf({ licence }: KlangPackage): string {
  const [first] = licence.texts;
  const plugin = licence.plugin ?? 'not said';
  const shown = first ? link(plugin, first) : text(plugin);
  return !licence.source || licence.source === licence.plugin
    ? shown
    : `${shown}; its source is under ${text(licence.source)}`;
}

/** What somebody without an installer does with the maker's own files. */
function byHand(way: ReadyMade, bundles: readonly PackageBundle[]): string {
  const files = way.files.map((file) => {
    const what = file.url
      ? `${code(basename(file.url))} from ${linked(file.url)}`
      : `a ${file.archive} that this feed serves`;
    return `   - ${macs(file.for)}: ${what}, ${size(file.bytes)}<br>SHA-256 ${code(file.sha256)}`;
  });
  const given = bundles.filter(({ format }) => way.gives?.includes(format) ?? true);
  return [
    `1. Download ${files.length === 1 ? 'the file' : 'the files for your Mac'}, and compare the digest:`,
    ...files,
    '2. Open it. Where it holds an installer package, that installs for every user of the Mac and asks for a password. Otherwise copy:',
    ...given.map(
      (one) =>
        `   - ${code(one.name)} to ${code(`~/Library/Audio/Plug-Ins/${bundlePlace(one).split('/')[0]}/`)}`,
    ),
    ...way.data.map(
      ({ from, to }) => `   - the folder ${code(from)} to ${code(`~/Library/${to}`)}`,
    ),
    '3. Start your DAW again.',
  ].join('\n');
}
function install(way: KlangPackage['install'][number], bundles: readonly PackageBundle[]): string {
  if (way.how === 'ready-made') return byHand(way, bundles);
  return `Built from ${linked(way.repository)}, commit ${code(way.commit)}, with ${way.recipe.system}.`;
}

/** Who answers for the package here, which may be another than who made the plugin. */
function publisherOf({ name, curates, domain }: Publisher): string {
  if (curates) return `${text(name)}, which has other people’s plugins`;
  return domain
    ? `${text(name)}, who showed that ${code(domain.name)} is theirs`
    : `${text(name)}. Nobody has checked who that is`;
}
/** Whose files they are to pass on, where this feed serves them. */
const SERVED = {
  licence: 'Its licence lets anyone pass it on',
  agreement: 'Its maker agreed to it',
  own: 'The publisher says it is their own',
} as const;
function servedBy(manifest: KlangPackage): string {
  const ways = manifest.install.flatMap((way) =>
    way.how === 'ready-made' && way.permission ? [way.permission] : [],
  );
  return ways
    .map(({ basis, reference }) => `${SERVED[basis]}${reference ? ` (${text(reference)})` : ''}`)
    .join('; ');
}

export function pluginPage(shown: Shown): string {
  const { manifest, names, publisher, repository, withdrawn } = shown;
  const { product, licence, links, release, contents, revision, id, updates, provenance } =
    manifest;
  const { bundles, plugins } = contents;
  const { answers, looks } = answersOf({ manifest, needsNewer: false }, null);
  const early = answers.filter(({ tell }) => tell === 'before-installing');
  // What the facts below don't have.
  const found = answers.filter(({ tell, look }) => tell === 'page' && look);
  const known = [...found.map(({ says }) => says), ...notesBeside(manifest)];
  const facts: [string, string | false | null | undefined][] = [
    ['Maker', text(product.maker)],
    ['Offered by', publisher && publisherOf(publisher)],
    ['Type', typeOf(manifest)],
    ['Plugins in it', plugins.length > 1 && text(plugins.map(({ name }) => name).join(', '))],
    ['Licence', licenceOf(manifest)],
    ['Copyright', licence.copyright && text(licence.copyright)],
    [
      'Parts under other terms',
      licence.thirdParty
        .map((one) => text(one.licence ? `${one.name}: ${one.licence}` : one.name))
        .join('; '),
    ],
    ['Version', release && `${text(release.version)}, of ${release.publishedAt}`],
    ['Website', links.website && linked(links.website)],
    ['Manual', links.manual && linked(links.manual)],
    ['Source', links.source && linked(links.source)],
    ['Formats', formatsOf(bundles).join(', ')],
    ['Its maker also has', release && text(release.alsoOffers.join(', '))],
    [
      'Oldest macOS',
      answers.flatMap(({ kind, details }) =>
        kind === 'needs.macos' ? [String(details.macos)] : [],
      )[0],
    ],
    [
      'It also places',
      contents.data
        .map(({ to, purpose }) => `${code(`~/Library/${to}`)}: ${text(purpose)}`)
        .join('<br>'),
    ],
    ['This feed serves its files', servedBy(manifest)],
    ['Newer versions are looked for at', updates && linked(updates.repository)],
    ['Support its maker', (links.support ?? []).map(linked).join(', ')],
    [
      'Looked at for what it does',
      looks
        .map(({ by, version }) => `${by ? LOOKER[by] : 'Somebody'}, version ${text(version)}`)
        .join('; '),
    ],
    ['Who wrote this page', ORIGIN[provenance.origin]],
    ['Size on disk', bundles.length > 0 && size(bundles.reduce((sum, one) => sum + one.bytes, 0))],
    ['Package', `${code(id)}, revision ${revision}`],
  ];
  const signing = manifest.install.flatMap((way) => (way.how === 'ready-made' ? way.signing : []));
  const examples = examplesOf(manifest);
  const site = links.website ?? links.source;
  const videos = links.videos ?? [];
  const parts: (string | false)[] = [
    MADE,
    `# ${text(product.name)}`,
    withdrawn !== null &&
      `> **Version ${text(release?.version ?? String(revision))} was withdrawn, and nobody should have it.** ${text(withdrawn)}\n>\n> *What is placed*, below, names what to remove.`,
    `**${text(product.tagline)}**`,
    ...picturesOf(manifest).flatMap(({ sha256, alt, caption }) => {
      const name = names.get(sha256);
      return name
        ? [`![${text(alt)}](<${revision}/media/${name}>)${caption ? `\n\n*${text(caption)}*` : ''}`]
        : [];
    }),
    text(product.summary),
    text(product.description),
    examples.length > 0 &&
      `## Hear it\n\n${examples
        .map(({ example, before, notes }) => {
          const link = (what: string, sha256: string) =>
            `[${what}](<${revision}/media/${names.get(sha256)}>)`;
          return `- **${text(example.title)}**: ${before ? `${link('without it', before.sha256)}, ` : ''}${link(before ? 'with it' : 'listen', example.sha256)}${notes ? `, ${link('the notes', notes.sha256)}` : ''}. ${text(example.alt)}${example.settings ? ` Set to: ${text(example.settings)}.` : ''}${before && !example.matched ? ' It is not made equally loud.' : ''}${example.version === release?.version ? '' : ` Recorded with version ${text(example.version)}.`}`;
        })
        .join('\n')}`,
    videos.length > 0 &&
      `## See it\n\n${videos.map(({ url, title, by }) => `- [${text(title)}](<${url}>), by ${text(by)}`).join('\n')}`,
    (product.goodFor?.length ?? 0) > 0 &&
      `## Good for\n\n${product.goodFor?.map((one) => `- ${text(one)}`).join('\n')}`,
    product.features.length > 0 &&
      `## What it offers\n\n${product.features.map((one) => `- ${text(one)}`).join('\n')}`,
    (product.controls?.length ?? 0) > 0 &&
      `## Its main controls\n\n${table(
        ['Control', 'What it does'],
        (product.controls ?? []).map(({ name, does }) => [text(name), text(does)]),
      )}`,
    `## Facts\n\n${table(
      ['', ''],
      facts.flatMap(([name, value]) => (value ? [[name, value]] : [])),
    )}`,
    early.length > 0 &&
      `## Before it is installed\n\n${early.map(({ says }) => `- ${text(says)}`).join('\n')}`,
    known.length > 0 && `## Good to know\n\n${known.map((one) => `- ${text(one)}`).join('\n')}`,
    withdrawn === null &&
      `## Without an installer\n\n${
        manifest.install.map((way) => install(way, bundles)).join('\n\nOr:\n\n') ||
        `This feed describes the plugin and has no way to install it.${site ? ` Its maker does: ${linked(site)}.` : ''}`
      }`,
    bundles.length > 0 &&
      `## What is placed\n\n${table(
        ['Bundle', 'Plug-in', 'Native ID', 'Says it is', 'Signed'],
        bundles.flatMap((bundle) =>
          bundle.components.map((one) => [
            ...[code(bundle.name), text(one.name), code(one.nativeId)],
            text(bundle.reportedVersion ?? 'no version'),
            signingOf(bundle.name, signing),
          ]),
        ),
      )}`,
  ];
  if (repository?.startsWith('https://github.com/'))
    parts.push(
      `**[It does harm](<${repository}/security/advisories/new>)** · [Something is wrong with it, or you made it](<${repository}/issues/new/choose>)`,
    );
  return `${parts.filter((part) => part !== false).join('\n\n')}\n`;
}

const HEAD = [
  MADE,
  '# The plugins',
  table(['', 'Plugin', 'Type', 'Maker', 'Licence', 'Version'], []),
];
/** Every plugin, by what it is and then by its name. */
export function listPage(all: readonly Shown[]): string {
  const by = ({ manifest: { contents, product } }: Shown) =>
    [contents.plugins[0]?.kind ?? '', product.categories[0] ?? '', product.name].join('\n');
  const rows = [...all]
    .sort((a, b) => by(a).localeCompare(by(b), 'en', { numeric: true }))
    .map(({ manifest, names }) => {
      const { id, revision, product, release, media, licence } = manifest;
      const name = names.get(picturesOf({ media })[0]?.sha256 ?? '');
      return row([
        name ? `<img src="${id}/${revision}/media/${name}" width="160" alt="">` : '',
        `[${text(product.name)}](<${id}/README.md>)<br>${text(product.tagline)}`,
        ...[typeOf(manifest), text(product.maker), text(licence.plugin ?? '')],
        text(release?.version ?? ''),
      ]);
    });
  return `${[HEAD.join('\n\n'), ...rows].join('\n')}\n`;
}
