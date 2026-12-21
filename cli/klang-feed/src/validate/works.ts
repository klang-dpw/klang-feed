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
import type { Check } from './checks.ts';
import { type Bringing, eachOpened, MAC } from './opened.ts';
import type { Look } from './report.ts';

/** In dB: farther apart than this is another sound. Two builds of the same differ by their rounding, far below it. */
const ALIKE = -90;
/** In dB of full scale, on sound that peaks at −12: louder than this as it comes is a fault, and no taste. */
const LOUDEST = 40;
const SILENCE = -200;

/** A package, and the way to its files. */
interface Subject extends Bringing {
  readonly manifest: KlangPackage;
}
interface Trying {
  readonly host: TestHost;
  /** The kinds of code this Mac runs. */
  readonly runs: readonly Architecture[];
}
/** One plug-in, played as one kind of code. */
interface Tried {
  readonly name: string;
  readonly nativeId: string;
  readonly architecture: Architecture;
  readonly bundle: string;
  readonly played: Trial<Played>;
  /** Where its sound and its settings are left, for the next version. */
  readonly left: string;
}
const keyOf = ({ nativeId, architecture }: Tried) => `${nativeId} ${architecture}`;

export async function works(
  now: Subject,
  /** What people have now, or had last; null: this is the first. */
  before: Subject | null,
  { host, runs }: Trying,
): Promise<Look[]> {
  const looks: Look[] = [];
  const had = new Map<string, Tried>();
  // Its files may be gone from their address since: then nothing is said of what changed.
  const gone =
    before &&
    (await tryAll(before, { host, runs }, async (was) => void had.set(keyOf(was), was)).then(
      () => null,
      () => 'the files of the version before can’t be had',
    ));
  await tryAll(
    now,
    { host, runs },
    async (is) => {
      looks.push(...byItself(is));
      const was = had.get(keyOf(is));
      if (was) looks.push(...(await against(was, is, host)));
      else if (gone) looks.push(...COMPARED.map((check) => unknown(check, aboutOf(is), gone)));
    },
    (look) => looks.push(look),
  );
  return looks;
}

/** Plays every plug-in a package names, as every kind of code this Mac runs. */
async function tryAll(
  { manifest, bring, work }: Subject,
  { host, runs }: Trying,
  each: (tried: Tried) => Promise<void>,
  /** Told whether the bundle holds the plug-ins its package says, or can't be loaded at all. */
  tell: (look: Look) => void = () => {},
): Promise<void> {
  const inBundle = async (bundle: string, architecture: Architecture) => {
    const name = basename(bundle).normalize('NFC');
    const said = manifest.contents.bundles.find((one) => one.name === name);
    if (!said) return;
    const about = `${name}, ${MAC[architecture]}`;
    const by = host.asOn(architecture);
    const described = await by.describe(bundle);
    if (described.how !== 'answered') return tell(looked('works.loads', about, failing(described)));
    const ids = (all: readonly { readonly nativeId: string }[]) =>
      [...new Set(all.map(({ nativeId }) => componentKey(said.format, nativeId)))]
        .sort()
        .join(', ');
    const [expected, found] = [ids(said.components), ids(described.said.components)];
    tell(looked('id.wrong', about, found === expected ? null : found || 'none', expected));
    for (const { nativeId, name: called } of said.components) {
      const left = join(work, randomUUID());
      await mkdir(left);
      const played = await by.play(bundle, nativeId, left);
      const of = { name: `${called} (${said.format})`, nativeId, architecture, bundle };
      await each({ ...of, played, left });
    }
  };
  await eachOpened(
    manifest,
    { bring, work },
    async ({ ready, architectures }) => {
      for (const { root, from } of ready) {
        if (root !== 'plugins') continue;
        const has = await architecturesOf(from);
        for (const one of architectures)
          if (has.includes(one) && runs.includes(one)) await inBundle(from, one);
      }
    },
    (error) => {
      throw error;
    },
  );
}

const aboutOf = ({ name, architecture }: Tried) => `${name}, ${MAC[architecture]}`;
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
  const [about, { played }] = [aboutOf(tried), tried];
  if (played.how !== 'answered') return [looked('works.loads', about, failing(played))];
  const { inputs, outputs, controls, sound, moved, state } = played.said;
  const lost = state.lost ?? [];
  const called = (id: string) => controls.find((each) => each.id === id)?.name ?? id;
  const moving = controls.filter(({ moves }) => moves).length;
  // Some move each other, or show something: most of them don't.
  const mostly = lost.length > moving / 2;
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
        mostly && `${lost.length} of its ${moving} controls don’t come back`,
      ),
    ),
    looked(
      'works.recall',
      about,
      first(
        lost.length > 0 && !mostly && `controls that don’t come back: ${some(lost.map(called))}`,
      ),
    ),
  ];
}
/** A few of them, and how many more there are. */
const some = (all: readonly string[], by = ', ') =>
  [...all.slice(0, 5), ...(all.length > 5 ? [`and ${all.length - 5} more`] : [])].join(by);

const COMPARED = [
  ...(['works.state', 'works.controls', 'works.channels', 'works.delay'] as const),
  'works.same-sound',
] as const;
/** What is said of one held against the version before it. */
async function against(was: Tried, is: Tried, host: TestHost): Promise<Look[]> {
  const about = aboutOf(is);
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
    looked(
      'works.delay',
      about,
      own.delay === old.delay ? null : `${own.delay} samples`,
      `${old.delay} samples`,
    ),
    sameSound(about, old, own, after),
  ];
}
/** What a song saved with the version before finds: every control where it was. */
function settings(about: string, old: Played, own: Played, after: Trial<After>): Look {
  const { values: were, lost = [] } = old.state;
  if (!were) return unknown('works.state', about, 'the version before saves no settings');
  if (after.how !== 'answered')
    return looked(
      'works.state',
      about,
      `with the settings of the version before ${failing(after)}`,
    );
  const { opens, values } = after.said;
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
function sameSound(about: string, old: Played, own: Played, after: Trial<After>): Look {
  const check = 'works.same-sound';
  if (after.how !== 'answered') return unknown(check, about, failing(after));
  if (Math.max(old.again, own.again) > ALIKE)
    return unknown(check, about, 'it never sounds the same twice');
  const { channels, apart } = after.said;
  if (channels !== own.outputs)
    return unknown(check, about, 'it has other outputs than the version before');
  const found = `as it comes, up to ${apart.toFixed(0)} dB of full scale away from the version before`;
  return looked(check, about, apart > ALIKE ? found : null);
}
