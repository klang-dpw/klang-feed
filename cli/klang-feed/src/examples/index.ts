/**
 * Sound examples: a few seconds of music without a plugin and with it, equally loud, made so that anyone can make them again
 * from what is written beside them. They go into the plugin's draft, as a person listens before the feed has them.
 *
 * This opens the plugin's files and runs it, as you.
 */
import { basename, join } from 'node:path';
import {
  type Example,
  examplesOf,
  type KlangPackage,
  type PackageBundle,
} from '@klang-feed/package';
import { fileDigest } from '@klang-feed/verify';
import { bring } from '../bring.ts';
import type { Recipe } from '../documents.ts';
import { digestOf, type FeedFolder, type MediaFile, Wrong } from '../folder.ts';
import type { Controls, TestHost, Trial } from '../host.ts';
import { type Draft, type Drafted, keepDraft, newestOf, openDraft } from '../new.ts';
import { eachOpened } from '../validate/opened.ts';
import { TOOL } from '../validate/report.ts';
import type { Web } from '../validate/web.ts';
import { leaveFolder, workFolder } from '../work.ts';
import { loudness } from './loudness.ts';
import {
  faded,
  flacOf,
  inDecibels,
  leaveSound,
  peakOf,
  readSound,
  type Sound,
  takeSound,
} from './sound.ts';

/** How loud every example is, in LUFS, so that one page is as loud as the next; and the highest a sample may be, in dB. */
const LOUDNESS = -18;
const HIGHEST = -1;
/** In dB: nearer than this to what it was given, a plug-in did nothing. */
const NOTHING = -70;

export interface ExampleOptions {
  readonly id: string;
  /** Which of the package's plugins; without it, its only one. */
  readonly plugin?: string | undefined;
  readonly sound: string;
  readonly from: number;
  readonly seconds: number;
  readonly title: string;
  /** What to listen for. */
  readonly alt: string;
  /** Whose the music is, with its terms. */
  readonly credit: string;
  /** `<control>=<words>`, in the plug-in's own, or `<control>:=<number>`; a control is its name, or `#<id>`. */
  readonly set: readonly string[];
  /** Where its controls are, in a person's words; without it, in the plug-in's. */
  readonly settings?: string | undefined;
  /** The change in level is what the plugin does: it stays. */
  readonly asItIs: boolean;
}
export interface Tools {
  readonly host: TestHost;
  readonly web: Web | null;
}
/** Makes one, and puts it into the plugin's draft in the place of any of the same title. */
export async function example(folder: FeedFolder, o: ExampleOptions, tools: Tools): Promise<Draft> {
  const draft = await openDraft(folder, o.id, tools.host);
  return keepDraft(draft, await withExample(folder, draft, o, tools));
}
/** Makes those of a draft again whose music is among these files, with the release the draft is of. */
export async function again(
  folder: FeedFolder,
  { id, sounds }: { readonly id: string; readonly sounds: readonly string[] },
  tools: Tools,
): Promise<Draft> {
  const draft = await openDraft(folder, id, tools.host);
  const files = new Map(
    await Promise.all(sounds.map(async (path) => [await fileDigest(path), path] as const)),
  );
  let now: Drafted = draft;
  for (const { example: was, before } of examplesOf(draft.manifest)) {
    const recipe = draft.recipes.find(({ sha256 }) => sha256 === was.sha256);
    if (!recipe) throw new Wrong(`Nothing says how “${was.title}” was made.`);
    const { name, sha256, from, seconds } = recipe.material;
    const sound = files.get(sha256);
    if (!sound) throw new Wrong(`“${was.title}” is made of ${name}: give it with --sound.`);
    now = await withExample(
      folder,
      now,
      {
        ...{ id, sound, from, seconds, plugin: was.plugin, title: was.title, alt: was.alt },
        ...{ credit: before?.credit ?? was.credit, asItIs: !was.matched },
        settings: was.settings ?? undefined,
        set: recipe.set.map((one) => `#${one.id}:=${one.value}`),
      },
      tools,
    );
  }
  return keepDraft(draft, now);
}
/** What a plugin's controls are, and what they say, for whoever writes an example. */
export async function controls(
  folder: FeedFolder,
  { id, plugin }: { readonly id: string; readonly plugin?: string | undefined },
  tools: Tools,
): Promise<Controls['controls']> {
  const manifest = await newestOf(folder, id);
  const work = await workFolder('controls');
  try {
    return await withPlugin(
      folder,
      manifest,
      { plugin, work, ...tools },
      async (at) => answered(await tools.host.controls(at.bundle, at.nativeId)).controls,
    );
  } finally {
    await leaveFolder(work);
  }
}

async function withExample(
  folder: FeedFolder,
  draft: Drafted,
  o: ExampleOptions,
  { host, web }: Tools,
): Promise<Drafted> {
  const { manifest } = draft;
  const credit =
    (await folder.publisher(o.id.split('/')[0] as string))?.name ?? manifest.product.maker;
  const work = await workFolder('example');
  try {
    const material = faded(await readSound(o.sound, o, work));
    await leaveSound(material, join(work, 'in.f32'));
    return await withPlugin(folder, manifest, { plugin: o.plugin, work, host, web }, async (at) => {
      const { channels, set } = answered(await host.record(at.bundle, at.nativeId, work, o.set));
      const [dry, wet] = await Promise.all(
        ['before', 'example'].map((side) => takeSound(join(work, `${side}.f32`), channels)),
      );
      const gains = evened(dry as Sound, wet as Sound, o.asItIs);
      const sides = {
        before: await flacOf(dry as Sound, gains.before, work),
        example: await flacOf(wet as Sound, gains.example, work),
      };
      const said = set.map(({ name, says }) => `${name} ${says}`).join(', ');
      const form = { type: 'audio/flac', rate: 48_000, channels } as const;
      const frames = (dry as Sound).samples.length / channels;
      const its = (bytes: Uint8Array) => ({
        ...{ ...form, frames, bytes: bytes.length, sha256: digestOf(bytes) },
      });
      const made: Example = {
        ...{ ...its(sides.example), role: 'example', title: o.title, alt: o.alt },
        ...{ plugin: at.plugin, version: manifest.release?.version ?? '', credit },
        ...{ settings: (o.settings ?? said) || null, matched: !o.asItIs },
        before: digestOf(sides.before),
      };
      const recipe: Recipe = {
        sha256: made.sha256,
        material: {
          ...{ name: basename(o.sound), sha256: await fileDigest(o.sound) },
          ...{ from: o.from, seconds: o.seconds },
        },
        ...{ format: at.format, nativeId: at.nativeId, processor: await host.mac() },
        ...{ set: [...set], gains, madeWith: `${TOOL.name} ${TOOL.version}` },
      };
      return placed(draft, { made, sides, recipe, credit: o.credit });
    });
  } finally {
    await leaveFolder(work);
  }
}
/** By how much each side is made louder. */
function evened(dry: Sound, wet: Sound, asItIs: boolean): Recipe['gains'] {
  const [is, becomes] = [loudness(dry), loudness(wet)];
  if (is === null) throw new Wrong('The music is too quiet, or too short, to say how loud it is.');
  if (becomes === null) throw new Wrong('What comes out of the plugin is too quiet to be heard.');
  const before = LOUDNESS - is;
  const after = asItIs ? before : LOUDNESS - becomes;
  // Both alike: one that has to be lower takes the other along.
  const over = Math.max(inDecibels(peakOf(dry)) + before, inDecibels(peakOf(wet)) + after, HIGHEST);
  const rounded = (gain: number) => Math.round((gain - over + HIGHEST) * 1000) / 1000;
  const gains = { before: rounded(before), example: rounded(after) };
  const [one, other] = [10 ** (gains.before / 20), 10 ** (gains.example / 20)];
  const apart = dry.samples.reduce(
    (most, value, index) =>
      Math.max(most, Math.abs(value * one - (wet.samples[index] as number) * other)),
    0,
  );
  if (inDecibels(apart) < NOTHING)
    throw new Wrong('The plugin changes nothing that could be heard with these settings.');
  return gains;
}
/** A draft with this example in it, and without one of the same title, or a sound that nothing is heard against any more. */
function placed(
  { folder, manifest, media, recipes }: Drafted,
  o: {
    readonly made: Example;
    readonly sides: Readonly<Record<'before' | 'example', Uint8Array<ArrayBuffer>>>;
    readonly recipe: Recipe;
    readonly credit: string;
  },
): Drafted {
  const { made } = o;
  const { sha256, bytes, type, rate, channels, frames } = {
    ...made,
    ...{ sha256: made.before as string, bytes: o.sides.before.length },
  };
  const before = { sha256, bytes, type, rate, channels, frames, credit: o.credit } as const;
  const others = manifest.media.filter(
    (each) => !(each.role === 'example' && each.title === made.title) && each.sha256 !== sha256,
  );
  const all = [...others, { ...before, role: 'before' as const }, made];
  const heard = new Set(all.flatMap((each) => (each.role === 'example' ? [each.before] : [])));
  const kept = all.filter((each) => each.role !== 'before' || heard.has(each.sha256));
  const digests = new Set(kept.map((each) => each.sha256));
  const files = media.filter(({ bytes }) => {
    const digest = digestOf(bytes);
    return digests.has(digest) && digest !== sha256 && digest !== made.sha256;
  });
  const name = nameOf(made.title);
  for (const [as, bytes] of [
    [`${name}-before`, o.sides.before],
    [name, o.sides.example],
  ] as const) {
    // Two titles may well come to one name, and a disk may not tell large letters from small.
    const taken = files.some((each) => each.name.toLowerCase() === `${as}.flac`);
    files.push({ name: `${as}${taken ? `-${digestOf(bytes).slice(0, 12)}` : ''}.flac`, bytes });
  }
  return {
    folder,
    manifest: { ...manifest, media: kept },
    media: files,
    recipes: [
      ...recipes.filter((each) => digests.has(each.sha256) && each.sha256 !== made.sha256),
      o.recipe,
    ],
  };
}
const nameOf = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'example';

interface Lying {
  readonly bundle: string;
  readonly nativeId: string;
  readonly format: PackageBundle['format'];
  readonly plugin: string;
}
/** Works with a plugin of the package, out of its maker's own files, in the first of its formats this Mac can play. */
async function withPlugin<T>(
  folder: FeedFolder,
  manifest: KlangPackage,
  {
    plugin,
    work,
    host,
    web,
  }: Tools & { readonly plugin?: string | undefined; readonly work: string },
  use: (at: Lying) => Promise<T>,
): Promise<T> {
  const { plugins, bundles } = manifest.contents;
  const names = plugins.map(({ name }) => name);
  const which = plugin ?? (names.length === 1 ? names[0] : undefined);
  if (which === undefined || !names.includes(which))
    throw new Wrong(`Say which plugin, with --plugin: ${names.join(', ')}.`);
  const mac = await host.mac();
  const last = (await folder.revisions()).filter(({ id }) => id === manifest.id).at(-1);
  const hosted = last ? await folder.hosted(last) : [];
  const addressOf = (sha256: string) => hosted.find((each) => each.sha256 === sha256)?.from ?? null;
  const faults: unknown[] = [];
  const done: { with: T }[] = [];
  await eachOpened(
    manifest,
    {
      work,
      bring: (file) =>
        bring(folder, { ...file, from: file.url ?? addressOf(file.sha256) }, { web, work }),
    },
    async ({ architectures, ready }) => {
      if (done.length || !architectures.includes(mac)) return;
      for (const format of ['AU', 'VST3', 'CLAP'] as const)
        for (const bundle of bundles.filter((each) => each.format === format)) {
          const its = bundle.components.find((one) => one.plugin === which);
          const at = ready.find(
            (each) => basename(each.from).normalize('NFC') === bundle.name,
          )?.from;
          if (!its || !at || done.length) continue;
          done.push({
            with: await use({ bundle: at, nativeId: its.nativeId, format, plugin: which }),
          });
        }
    },
    (error) => faults.push(error),
  );
  const [first] = done;
  if (first) return first.with;
  throw faults[0] ?? new Wrong(`${which} has nothing that this Mac can play.`);
}
function answered<T>(trial: Trial<T>): T {
  if (trial.how === 'answered') return trial.said;
  throw new Wrong(trial.how === 'refused' ? trial.why : `The plugin ${trial.how}: ${trial.why}`);
}
