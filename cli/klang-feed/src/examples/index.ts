/**
 * Sound examples: a few seconds of music without a plugin and with it, equally loud, or a phrase that an instrument plays,
 * made so that anyone can make them again from what the plugin's page says (page.ts).
 *
 * This opens the plugin's files and runs it, as you.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  canonical,
  type Example,
  type KlangPackage,
  type Media,
  type PackageBundle,
  plain,
} from '@klang-feed/package';
import { bring } from '../bring.ts';
import type { PageSound, Recipe } from '../documents.ts';
import { bytesAt, digestOf, type FeedFolder, type MediaFile, Wrong } from '../folder.ts';
import type { Controls, TestHost, Trial } from '../host.ts';
import { newestOf, webpOf } from '../new.ts';
import { eachOpened } from '../validate/opened.ts';
import { TOOL } from '../validate/report.ts';
import { reason, type Web } from '../validate/web.ts';
import { leaveFolder, workFolder } from '../work.ts';
import { loudness } from './loudness.ts';
import { forHost, readMidi, type Score, writeMidi } from './midi.ts';
import {
  faded,
  flacOf,
  inDecibels,
  leaveSound,
  peakOf,
  RATE,
  readSound,
  type Sound,
  takeSound,
} from './sound.ts';

/** How loud every example is, in LUFS, so that one page is as loud as the next; and the highest a sample may be, in dB. */
const LOUDNESS = -18;
const HIGHEST = -1;
/** In seconds: the most a package may have of one. */
const LONGEST = 15;
/** In dB: nearer than this to what it was given, a plug-in did nothing. */
const NOTHING = -70;
/** Rises when the same recipe would sound otherwise than before, and every example is made anew then. */
const RECORDER = 1;
const MOST_MUSIC = 64 * 1024 * 1024;

export interface Tools {
  readonly host: TestHost;
  readonly web: Web | null;
}
/** What an example plays. */
export interface Material {
  readonly name: string;
  /** Where it lies on this Mac. What is somewhere else is brought by this, so only where it is played. */
  readonly bring: () => Promise<string>;
  readonly sha256: string;
  readonly from: number;
  readonly seconds: number;
  readonly bpm: number | null;
  /** Notes, as the feed has them; null: it is sound. */
  readonly score: Score | null;
  /** The settings that the plugin opens first, and which of its formats they are for. */
  readonly state: { readonly bytes: Uint8Array; readonly format: PackageBundle['format'] } | null;
  /** What that names, by the name it has there. */
  readonly files: readonly { readonly name: string; readonly bytes: Uint8Array }[];
}
/** What it was made into: what the manifest says of it, and the files. */
export interface Recorded {
  readonly media: readonly { readonly says: Media; readonly file: MediaFile }[];
  readonly recipe: Recipe;
  readonly presets: Presets | null;
}
type Presets = NonNullable<KlangPackage['contents']['plugins'][number]['presets']>;

export async function materialOf(
  { play, state: saved, files: named }: PageSound,
  { page, work, web }: { readonly page: string; readonly work: string; readonly web: Web | null },
): Promise<Material> {
  try {
    const state = saved
      ? {
          bytes: await bytesAt(join(page, saved)),
          format: saved.split('.').at(-2)?.toUpperCase() as PackageBundle['format'],
        }
      : null;
    // Many plugins save where their folders are, which has somebody's name in it: a feed is for everybody.
    if (state && /\/Users\/|\/\0U\0s\0e\0r\0s\0/.test(Buffer.from(state.bytes).toString('latin1')))
      throw new Wrong(`${saved} names a folder in somebody’s home: take it out`);
    if (named.length && !state) throw new Wrong('its “files” are for a “state” that names them');
    const files = await Promise.all(
      named.map(async (name) => ({ name, bytes: await bytesAt(join(page, name)) })),
    );
    if ('notes' in play) {
      const path = join(page, play.notes);
      const score = readMidi(await bytesAt(path));
      const seconds = (score.beats * 60) / score.bpm;
      const bring = async () => path;
      const own = {
        name: play.notes,
        bring,
        from: 0,
        seconds,
        bpm: score.bpm,
        score,
        state,
        files,
      };
      return { ...own, sha256: digestOf(writeMidi(score)) };
    }
    const { sound, from, seconds, bpm = null } = play;
    const own = { from, seconds, bpm, score: null, state, files };
    if (typeof sound === 'string') {
      const path = join(page, sound);
      return {
        ...own,
        name: sound,
        bring: async () => path,
        sha256: digestOf(await bytesAt(path)),
      };
    }
    const { url, sha256 } = sound;
    const name = basename(new URL(url).pathname);
    const bring = async () => {
      const path = join(work, `${sha256}-${name}`);
      if (!web) throw new Wrong(`It plays ${url}, and the web isn’t asked.`);
      const is = await readFile(path).then(
        (bytes) => digestOf(bytes),
        () => web.digest(url, MOST_MUSIC, path),
      );
      if (is !== sha256) throw new Wrong(`${url} is another file than its page says.`);
      return path;
    };
    return { ...own, name, bring: () => bring().catch(notHad), sha256 };
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      throw new Wrong(`It plays a file that isn’t in ${page}.`);
    return notHad(error);
  }
}
function notHad(error: unknown): never {
  throw error instanceof Wrong ? error : new Wrong(`What it plays can’t be had: ${reason(error)}`);
}
/**
 * Which example this would be: the same only of the same recipe, music and plugin. By this and never by its sound, as many a
 * plugin plays a little otherwise each time.
 */
export function keyOf(sound: PageSound, material: Material, manifest: KlangPackage): string {
  const { sha256, from, seconds, bpm, state, files: opened } = material;
  const files = manifest.install.flatMap((way) =>
    way.how === 'ready-made' ? way.files.map((each) => each.sha256) : [],
  );
  const { program = null, set, asItIs } = sound;
  const all = {
    ...{ recorder: RECORDER, files: files.sort(), plugin: whichOf(manifest, sound.plugin) },
    ...{ material: { sha256, from, seconds, bpm }, program, set, asItIs },
    ...(state ? { state: digestOf(state.bytes) } : {}),
    ...(opened.length
      ? { opened: opened.map(({ name, bytes }) => ({ name, sha256: digestOf(bytes) })) }
      : {}),
  };
  return createHash('sha256').update(canonical(all)).digest('hex');
}

/** Where the files lie that a state names: a place that is the same on every Mac, as a state holds it word for word. */
const OPENED = '/private/tmp/klang-example';

/** Plays it through the plugin, and makes of it what a package has. `credit`: who made the recording. */
export async function record(
  folder: FeedFolder,
  manifest: KlangPackage,
  sound: PageSound,
  {
    material,
    credit,
    files,
    host,
    web,
  }: Tools & {
    readonly material: Material;
    readonly credit: string;
    /** Where the plugin's own file is brought to, for the next sound as well. */
    readonly files: string;
  },
): Promise<Recorded> {
  const { title, listen: alt, asItIs, program, play } = sound;
  const { score, bpm, seconds, state } = material;
  const work = await workFolder('example');
  try {
    if (seconds > LONGEST)
      throw new Wrong(`It takes ${seconds.toFixed(1)} s, and ${LONGEST} is the most.`);
    if (score && asItIs) throw new Wrong('it has nothing to be as loud as: leave out asItIs');
    // The page says where its controls are, and no control says what was drawn.
    if (state && !sound.settings)
      throw new Wrong('say in “settings” what its state holds, in a person’s words');
    if (state) await writeFile(join(work, 'in.state'), state.bytes);
    if (material.files.length) {
      // Only its owner may write there, and what lay there is another one's: it isn't followed or kept.
      await rm(OPENED, { recursive: true, force: true });
      await mkdir(OPENED, { mode: 0o700 });
      for (const { name, bytes } of material.files) await writeFile(join(OPENED, name), bytes);
    }
    const frames = Math.round(seconds * RATE);
    if (!score)
      await leaveSound(
        faded(await readSound(await material.bring(), material, work)),
        join(work, 'in.f32'),
      );
    if (bpm)
      await writeFile(
        join(work, 'in.notes'),
        forHost({ bpm, notes: score?.notes ?? [] }, frames, RATE),
      );
    return await withPlugin(
      folder,
      manifest,
      {
        ...{ plugin: sound.plugin, work, files, host, web },
        ...(state ? { formats: [state.format] } : {}),
      },
      async (at) => {
        const settings = [...(program ? [`#program=${program}`] : []), ...sound.set];
        const its = answered(await host.record(at.bundle, at.nativeId, work, settings));
        const { channels } = its;
        const side = (name: string) => takeSound(join(work, `${name}.f32`), channels);
        const [dry, wet] = [score ? null : await side('before'), await side('example')];
        const gains = evened(dry, wet, asItIs);
        const before = dry && (await flacOf(dry, gains.before as number, work));
        const example = await flacOf(wet, gains.example, work);
        const notes = score && writeMidi(score);
        const chosen = its.set.find(({ id }) => id === PROGRAM)?.says ?? '';
        const start = {
          program: cut(chosen, 180) || null,
          set: its.set.filter(({ id }) => id !== PROGRAM).map(short),
          ...{ format: at.format, nativeId: at.nativeId },
        };
        const form = {
          type: 'audio/flac',
          rate: RATE,
          channels,
          frames: wet.samples.length / channels,
        } as const;
        const of = (bytes: Uint8Array) => ({ bytes: bytes.length, sha256: digestOf(bytes) });
        const made: Example = {
          ...{ ...form, ...of(example), role: 'example', title, alt, credit },
          ...{ plugin: at.plugin, version: manifest.release?.version ?? '' },
          ...{ settings: sound.settings ?? inWords(start), matched: !asItIs },
          before: before && digestOf(before),
          ...(notes ? { notes: digestOf(notes) } : {}),
          // Whoever starts from its controls alone wouldn't hear this.
          ...(settings.length && !state ? { start } : {}),
        };
        const name = nameOf(title);
        const file = (as: string, bytes: Uint8Array<ArrayBuffer>) => ({ name: as, bytes });
        return {
          media: [
            ...(before
              ? [
                  {
                    says: { ...form, ...of(before), role: 'before', credit: play.credit } as const,
                    file: file(`${name}-before.flac`, before),
                  },
                ]
              : []),
            { says: made, file: file(`${name}.flac`, example) },
            ...(notes
              ? [
                  {
                    says: {
                      ...of(notes),
                      type: 'audio/midi',
                      role: 'notes',
                      credit: play.credit,
                    } as const,
                    file: file(`${name}.mid`, notes),
                  },
                ]
              : []),
          ],
          presets: presetsOf(its.programs),
          recipe: {
            ...{ sha256: made.sha256, key: keyOf(sound, material, manifest) },
            material: {
              name: material.name,
              sha256: material.sha256,
              from: material.from,
              seconds,
            },
            ...{ format: at.format, nativeId: at.nativeId, processor: await host.mac() },
            ...{ gains, madeWith: `${TOOL.name} ${TOOL.version}` },
          },
        };
      },
    );
  } finally {
    if (material.files.length) await rm(OPENED, { recursive: true, force: true });
    await leaveFolder(work);
  }
}
/** What the test host calls the choice of a preset, among a plug-in's controls. */
const PROGRAM = 'program';
/** Words with the brackets of markup in them, which a package has none of: “Env -> Filter” and “< -40 dB”. */
const unbracketed = (words: string): string =>
  words.replace(
    /<-|->|[<>]/g,
    (each) => ({ '<-': '←', '->': '→', '<': '‹', '>': '›' })[each] ?? '',
  );
/** What a plug-in says, as a package may say it: of so many characters at most, none of them cut in half. */
const cut = (words: string, most: number) =>
  unbracketed(plain(words))
    .slice(0, most)
    .replace(/[\ud800-\udbff]$/, '');
const short = <T extends { name: string; says: string }>(one: T) => ({
  ...one,
  ...{ name: cut(one.name, 180), says: cut(one.says, 180) || '-' },
});
/** A number as somebody would say it: “299.9999084” is 300, and “0.4500000” is 0.45. */
const roundly = (says: string): string =>
  says
    .replace(/(?<![\d.])\d+\.\d+(?!\.?\d)/g, (each) => {
      const whole = each.indexOf('.');
      return String(
        Number(Number(each).toFixed(Math.max(0, 4 - (each.startsWith('0') ? 0 : whole)))),
      );
    })
    .replace(/(?<!\d)-0(?![\d.])/g, '0');
/**
 * A control and where it is. The words are the plug-in's own, without what a host writes for itself: digits that no
 * control has, a range in the place of a unit, a name padded to line up, and a switch that says twice that it is on.
 */
const inOneWord = ({
  name: its,
  says,
}: {
  readonly name: string;
  readonly says: string;
}): string => {
  const name = its.replace(/[\s_]+/g, ' ').trim();
  const is = roundly(says.replace(/\s+/g, ' ').trim()).replace(/ 0 ?- ?1$/, '');
  const [, what] = /^(.*\S) on$/i.exec(name) ?? [];
  const state = { on: 'On', 1: 'On', off: 'Off', 0: 'Off' }[is.toLowerCase()];
  if (what && state) return `${what} ${state}`;
  const [, of, unit] = /^(.*\S) \((dB|k?Hz|ms|s|%)\)$/.exec(name) ?? [];
  return of && /^[+-]?[\d.]+$/.test(is) ? `${of} ${is} ${unit}` : `${name} ${is}`;
};
/** Where its controls are, in the plug-in's own words. */
export const inWords = (start: Example['start']): string | null =>
  cut(
    [...(start?.program ? [start.program] : []), ...(start?.set ?? []).map(inOneWord)].join(', '),
    320,
  ) || null;
/** What it brings, where it says more than numbers: a synthesizer that calls them “Program 1” has none to speak of. */
function presetsOf(programs: readonly string[]): Presets | null {
  const names = programs
    .map((each) => cut(each, 80).trim())
    .filter(
      (each) =>
        each &&
        !/^(?:(?:program|preset|patch|bank)\s*)?[\d\s:.-]*$|^(?:init|default|empty)\b/i.test(each),
    );
  return names.length > 1 ? { count: programs.length, names: names.slice(0, 24) } : null;
}
/** By how much each side is made louder. */
function evened(dry: Sound | null, wet: Sound, asItIs: boolean): Recipe['gains'] {
  const rounded = (gain: number) => Math.round(gain * 1000) / 1000;
  const becomes = loudness(wet);
  if (!dry) {
    if (becomes === null) throw new Wrong('What it plays is too quiet to be heard.');
    const gain = LOUDNESS - becomes;
    const over = Math.max(0, inDecibels(peakOf(wet)) + gain - HIGHEST);
    return { before: null, example: rounded(gain - over) };
  }
  const is = loudness(dry);
  if (is === null) throw new Wrong('The music is too quiet, or too short, to say how loud it is.');
  if (becomes === null) throw new Wrong('What comes out of the plugin is too quiet to be heard.');
  const before = LOUDNESS - is;
  const after = asItIs ? before : LOUDNESS - becomes;
  // Both alike: one that has to be lower takes the other along.
  const over = Math.max(inDecibels(peakOf(dry)) + before, inDecibels(peakOf(wet)) + after, HIGHEST);
  const gains = {
    before: rounded(before - over + HIGHEST),
    example: rounded(after - over + HIGHEST),
  };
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
const nameOf = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'example';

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

/** What a plugin saves as it opens, and in which format: for somebody to change, and to record with. */
export async function saves(
  folder: FeedFolder,
  { id, plugin }: { readonly id: string; readonly plugin?: string | undefined },
  formats: readonly PackageBundle['format'][],
  tools: Tools,
): Promise<Uint8Array> {
  const manifest = await newestOf(folder, id);
  const work = await workFolder('settings');
  try {
    return await withPlugin(folder, manifest, { plugin, work, formats, ...tools }, async (at) => {
      answered(await tools.host.settings(at.bundle, at.nativeId, work));
      return bytesAt(join(work, 'settings'));
    });
  } finally {
    await leaveFolder(work);
  }
}

/** A picture of a plugin's window as it opens, as WebP: on a Retina screen where this Mac has or makes one. */
export async function pictureOf(
  folder: FeedFolder,
  { id, plugin }: { readonly id: string; readonly plugin?: string | undefined },
  tools: Tools,
): Promise<{ readonly bytes: Uint8Array; readonly scale: number }> {
  const manifest = await newestOf(folder, id);
  const work = await workFolder('picture');
  try {
    return await withPlugin(
      folder,
      manifest,
      // The test host shows no other format's window.
      { plugin, work, formats: ['VST3'], ...tools },
      async (at) => {
        const sharp = await tools.host.picture(at.bundle, at.nativeId, work, true);
        const { scale } = answered(
          sharp.how === 'answered'
            ? sharp
            : await tools.host.picture(at.bundle, at.nativeId, work, false),
        );
        return {
          bytes: await webpOf(join(work, 'picture.png'), join(work, 'picture.webp')),
          scale,
        };
      },
    );
  } finally {
    await leaveFolder(work);
  }
}

function whichOf({ contents }: KlangPackage, plugin: string | undefined): string {
  const names = contents.plugins.map(({ name }) => name);
  const which = plugin ?? (names.length === 1 ? names[0] : undefined);
  if (which === undefined || !names.includes(which))
    throw new Wrong(`Say which plugin: ${names.join(', ')}.`);
  return which;
}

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
    files = work,
    formats = ['AU', 'VST3', 'CLAP'],
    host,
    web,
  }: Tools & {
    readonly plugin?: string | undefined;
    readonly work: string;
    readonly files?: string;
    readonly formats?: readonly PackageBundle['format'][];
  },
  use: (at: Lying) => Promise<T>,
): Promise<T> {
  const { bundles } = manifest.contents;
  const which = whichOf(manifest, plugin);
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
        bring(folder, { ...file, from: file.url ?? addressOf(file.sha256) }, { web, work: files }),
    },
    async ({ architectures, ready }) => {
      if (done.length || !architectures.includes(mac)) return;
      for (const format of formats)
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
  throw faults[0] ?? new Wrong(`${which} has no ${formats.join(', ')} that this Mac can play.`);
}
function answered<T>(trial: Trial<T>): T {
  if (trial.how === 'answered') return trial.said;
  throw new Wrong(trial.how === 'refused' ? trial.why : `The plugin ${trial.how}: ${trial.why}`);
}
