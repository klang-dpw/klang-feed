/**
 * Level 5: whether a plug-in works, and whether one who has the version before finds everything as it was. It runs the
 * plug-in's code as whoever asks, in the test host. That finds accidents and never malice: a plug-in runs in the process
 * that answers, and could write the answer itself. So it is asked only of what level 4 found nothing against.
 */
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { type Architecture, componentKey, type KlangPackage } from '@klang-feed/package';
import { architecturesOf } from '@klang-feed/verify';
import type { After, Played, TestHost, Trial } from '../host.ts';
import type { Validators } from '../validators.ts';
import type { Check } from './checks.ts';
import { onePerThing } from './contents.ts';
import { type Bundle, formats } from './formats.ts';
import { COMPARED, MAC } from './macs.ts';
import { type Bringing, eachOpened } from './opened.ts';
import type { Look } from './report.ts';

/** In dB: farther apart than this is another sound. Two builds of the same differ by their rounding, far below it. */
const ALIKE = -90;
/** In dB of full scale, on sound that peaks at −12: louder than this as it comes is a fault, and no taste. */
const LOUDEST = 40;
const SILENCE = -200;
/** Of a sound below this nothing could be told: a difference in it is too small to count. */
const HEARD = -60;
/** For the makers' validators, of all a package has: a job on a Mac has its own end, and a report is written before that or never. */
const LONGEST_BY_OTHERS = 12 * 60_000;

/** A package, and the way to its files. */
interface Subject extends Bringing {
  readonly manifest: KlangPackage;
}
interface Trying {
  readonly host: TestHost;
  /** The kind of Mac this is. */
  readonly mac: Architecture;
  /** The makers' own validators, which are asked of the new version alone. */
  readonly validators?: Validators | undefined;
}
/** One plug-in, played as one kind of code. */
interface Tried {
  /** As results name it. */
  readonly about: string;
  readonly key: string;
  readonly nativeId: string;
  readonly architecture: Architecture;
  readonly bundle: string;
  readonly played: Trial<Played>;
  /** Where its sound and its settings are left, for the next version. */
  readonly left: string;
}
/** What names one plug-in in a result, by what a DAW goes by: its name, and its native ID where two are called alike. */
export function namesIn({ contents }: KlangPackage): Map<string, string> {
  const all = contents.bundles.flatMap(({ format, components }) =>
    components.map(({ nativeId, name }) => ({
      ...{ key: componentKey(format, nativeId), nativeId, name: `${name} (${format})` },
    })),
  );
  const once = (name: string) => all.filter((each) => each.name === name).length === 1;
  return new Map(
    all.map(({ key, nativeId, name }) => [key, once(name) ? name : `${name} ${nativeId}`]),
  );
}
export const on = (about: string, mac: Architecture) => `${about}, ${MAC[mac]}`;

export async function works(
  now: Subject,
  /** What people have now, or had last; null: this is the first. */
  before: Subject | null,
  { host, mac, validators }: Trying,
): Promise<Look[]> {
  const looks: Look[] = [];
  const its = validators?.within(LONGEST_BY_OTHERS);
  const had = new Map<string, Tried>();
  // Its files may be gone from their address since: then nothing is said of what changed.
  const gone =
    before &&
    (await tryAll(before, { host, mac }, async (was) => void had.set(was.key, was)).then(
      () => null,
      () => 'the files of the version before can’t be had',
    ));
  await tryAll(
    now,
    { host, mac },
    async (is) => {
      looks.push(...byItself(is));
      if (!before) return;
      const was = had.get(is.key);
      if (was) looks.push(...(await against(was, is, host)));
      else if (!namesIn(before.manifest).has(is.key))
        looks.push(looked('works.new', is.about, 'the version before had none of it'));
      else {
        const why = gone ?? 'the version before has none for this Mac';
        looks.push(...COMPARED.map((check) => unknown(check, is.about, why)));
      }
    },
    (look) => looks.push(look),
    async (bundle) => {
      if (its) looks.push(...(await formats(bundle, its, mac)));
    },
  );
  // Two files may each have one: what is wrong with either is told.
  return onePerThing(looks);
}

/** Plays every plug-in a package names, as this kind of Mac has it. */
async function tryAll(
  { manifest, bring, work }: Subject,
  { host, mac }: Trying,
  each: (tried: Tried) => Promise<void>,
  /** Told whether the bundle holds the plug-ins its package says, or can't be loaded at all. */
  tell: (look: Look) => void = () => {},
  /** Given each bundle that could be loaded, once its plug-ins were played. */
  whole: (bundle: Bundle) => Promise<void> = async () => {},
): Promise<void> {
  const names = namesIn(manifest);
  const kinds = new Map(manifest.contents.plugins.map(({ name, kind }) => [name, kind]));
  const inBundle = async (bundle: string) => {
    const name = basename(bundle).normalize('NFC');
    const said = manifest.contents.bundles.find((one) => one.name === name);
    if (!said) return;
    const about = on(name, mac);
    const by = host.asOn(mac);
    const described = await by.describe(bundle);
    if (described.how !== 'answered') return tell(looked('works.loads', about, failing(described)));
    const ids = (all: readonly { readonly nativeId: string }[]) =>
      [...new Set(all.map(({ nativeId }) => componentKey(said.format, nativeId)))]
        .sort()
        .join(', ');
    const [expected, found] = [ids(said.components), ids(described.said.components)];
    tell(looked('id.wrong', about, found === expected ? null : found || 'none', expected));
    for (const { nativeId, name: called, plugin } of said.components) {
      const key = componentKey(said.format, nativeId);
      const of = { about: on(names.get(key) ?? called, mac), key, nativeId, architecture: mac };
      const is = described.said.components.find(
        (one) => componentKey(said.format, one.nativeId) === key,
      );
      if (is) {
        const kind = kinds.get(plugin);
        tell(
          looked(
            'works.kind',
            of.about,
            is.kind && kind && is.kind !== kind ? is.kind : null,
            kind ?? '',
          ),
        );
        tell(
          looked('works.named', of.about, is.name === called ? null : `it calls itself ${is.name}`),
        );
      }
      const left = join(work, randomUUID());
      await mkdir(left);
      const played = await by.play(bundle, nativeId, left);
      await each({ ...of, bundle, played, left });
    }
    const nativeIds = said.components.map(({ nativeId }) => nativeId);
    await whole({ at: bundle, name, format: said.format, nativeIds });
  };
  await eachOpened(
    manifest,
    { bring, work },
    async ({ ready, architectures }) => {
      for (const { root, from } of ready) {
        if (root !== 'plugins') continue;
        const has = await architecturesOf(from);
        if (architectures.includes(mac) && has.includes(mac)) await inBundle(from);
      }
    },
    (error) => {
      throw error;
    },
  );
}

const HOW = { refused: 'it can’t be loaded', crashed: 'it crashed', hung: 'it hung' } as const;
const failing = ({ how, why }: Exclude<Trial<unknown>, { how: 'answered' }>) =>
  `${HOW[how]}: ${why}`;
/** `found`: what is wrong; null: nothing is. */
const looked = (check: Check, about: string, found: string | null, expected?: string): Look =>
  found === null ? { check, about, saw: 'right' } : { check, about, saw: 'wrong', found, expected };
/** What couldn't be compared, and why: never a pass. */
const unknown = (check: Check, about: string, found: string): Look => ({
  ...{ check, about, saw: 'nothing', found },
});
/** The first of these that is so. */
const first = (...all: readonly (string | false | undefined)[]) => all.find(Boolean) || null;

/** What is said of one plug-in alone. */
function byItself(tried: Tried): Look[] {
  const { about, played } = tried;
  if (played.how !== 'answered') return [looked('works.loads', about, failing(played))];
  const { inputs, outputs, controls, sound, moved, state } = played.said;
  const lost = state.lost ?? [];
  const called = (id: string) => controls.find((each) => each.id === id)?.name ?? id;
  const moving = controls.filter(({ moves }) => moves).length;
  // Some move each other, or show something: most of them don't.
  const mostly = lost.length > moving / 2;
  // Some show a host old values of what they did open. That they did is heard: it sounds as the one that saved them, and
  // no more as a new one.
  const { apart = 0, changed = -400, peak = -400, again = -400 } = state.moved ?? {};
  const isSteady = again <= ALIKE;
  const isBack = apart <= ALIKE && changed > ALIKE && peak >= HEARD;
  return [
    looked('works.loads', about, null),
    looked(
      'works.sounds',
      about,
      first(
        sound.broken > 0 && `${sound.broken} samples that are no number`,
        moved.broken > 0 && `${moved.broken} samples that are no number, while its controls move`,
        sound.peak > LOUDEST && `${sound.peak.toFixed(0)} dB above full scale as it comes`,
      ),
    ),
    looked(
      'works.silent',
      about,
      first(inputs > 0 && outputs > 0 && sound.peak < SILENCE && 'as it comes, nothing comes out'),
    ),
    looked(
      'works.keeps',
      about,
      first(
        state.problem && `its settings can’t be saved: ${state.problem}`,
        state.opens === false && 'it refuses the settings it saved',
        moving > 0 && state.kept === false && 'it saves nothing of what was set',
        mostly &&
          !isBack &&
          `${lost.length} of its ${moving} controls don’t come back${isSteady ? '' : ', by what it shows of them: it never sounds the same twice, so its sound can’t tell'}`,
      ),
    ),
    looked(
      'works.recall',
      about,
      first(
        lost.length > 0 && !mostly && `controls that don’t come back: ${some(lost.map(called))}`,
        mostly &&
          isBack &&
          `${lost.length} of its ${moving} controls show old values, though its sound comes back`,
      ),
    ),
  ];
}
/** A few of them, and how many more there are. */
const some = (all: readonly string[], by = ', ') =>
  [...all.slice(0, 5), ...(all.length > 5 ? [`and ${all.length - 5} more`] : [])].join(by);

/** What is said of one held against the version before it. */
async function against(was: Tried, is: Tried, host: TestHost): Promise<Look[]> {
  const { about } = is;
  if (was.played.how !== 'answered' || is.played.how !== 'answered') {
    const which = is.played.how === 'answered' ? 'the version before' : 'it';
    return COMPARED.map((check) => unknown(check, about, `${which} doesn’t play`));
  }
  const [old, own] = [was.played.said, is.played.said];
  const after = await host.asOn(is.architecture).after(is.bundle, is.nativeId, was.left);
  const [had, has] = [old, own].map((of) => `${of.inputs} in, ${of.outputs} out`) as [
    string,
    string,
  ];
  return [
    settings(about, old, own, after),
    controls(about, old, own),
    looked('works.channels', about, has === had ? null : has, had),
    delay(about, old, own, after),
    sameSound(about, old, own, after),
  ];
}
/** What a song saved with the version before finds: every control where it was. */
function settings(about: string, old: Played, own: Played, after: Trial<After>): Look {
  const { values: were, lost = [] } = old.state;
  // Where the version before saves none, there is nothing that could open otherwise.
  if (!were) return looked('works.state', about, null);
  if (after.how !== 'answered')
    return looked(
      'works.state',
      about,
      `with the settings of the version before ${failing(after)}`,
    );
  const { opens, values = {} } = after.said;
  if (!opens) return looked('works.state', about, 'it refuses the settings of the version before');
  const elsewhere = own.controls.filter(({ id, least, most }) => {
    const [had, has] = [were[id], values[id]];
    // What the version before didn't get back itself says nothing of this one.
    if (had === undefined || has === undefined || lost.includes(id)) return false;
    return Math.abs(has - had) > 0.01 * Math.abs(most - least);
  });
  const names = elsewhere.map(({ name }) => name);
  return looked(
    'works.state',
    about,
    first(names.length > 0 && `controls that open elsewhere: ${some(names)}`),
  );
}
/** What a song's automation finds: every control it may move, by its ID, with the same name and range. */
function controls(about: string, old: Played, own: Played): Look {
  const now = new Map(own.controls.map((each) => [each.id, each]));
  const wrong = old.controls.flatMap(({ id, name, least, most, moves }) => {
    if (!moves) return [];
    const is = now.get(id);
    if (!is?.moves) return [`${name} is gone`];
    if (is.least !== least || is.most !== most)
      return [`${name} went from ${least} to ${most}, and goes from ${is.least} to ${is.most}`];
    return is.name === name ? [] : [`${name} is ${is.name} now`];
  });
  return looked('works.controls', about, wrong.length ? some(wrong, '; ') : null);
}
/** As it comes, and with its controls moved, as a delay may hang on them. */
function delay(about: string, old: Played, own: Played, after: Trial<After>): Look {
  const moved = after.how === 'answered' ? after.said.moved : undefined;
  const [had, has] = [
    [old.delay, moved?.opens ? old.state.moved?.delay : undefined],
    [own.delay, moved?.opens ? moved.delay : undefined],
  ].map((all) => `${[...new Set(all.filter((one) => one !== undefined))].join(' or ')} samples`);
  return looked('works.delay', about, has === had ? null : (has ?? null), had);
}
/** As it comes, and with every control moved: a song has them where somebody put them. */
function sameSound(about: string, old: Played, own: Played, after: Trial<After>): Look {
  const check = 'works.same-sound';
  if (after.how !== 'answered') return unknown(check, about, failing(after));
  const { channels, apart, moved } = after.said;
  if (channels !== own.outputs)
    return unknown(check, about, 'it has other outputs than the version before');
  const away = (how: string, by: number) =>
    by > ALIKE && `${how}, up to ${by.toFixed(0)} dB of full scale away from the version before`;
  const steady = Math.max(old.again, own.again) <= ALIKE;
  const other = first(
    steady && away('as it comes', apart),
    moved?.opens &&
      (old.state.moved?.again ?? 0) <= ALIKE &&
      away('with its controls moved', moved.apart),
  );
  if (other) return looked(check, about, other);
  // Silence is like any silence, and so is a hiss: one that waits for a file was compared with nothing.
  if (!old.outputs || Math.max(old.sound.peak, old.state.moved?.peak ?? -400) < HEARD)
    return unknown(check, about, 'it made no sound to compare');
  if (!steady || (moved?.opens && (old.state.moved?.again ?? 0) > ALIKE))
    return unknown(check, about, 'it never sounds the same twice');
  if (old.state.moved && !moved?.opens)
    return unknown(check, about, 'it doesn’t open the settings of the version before');
  return looked(check, about, null);
}
