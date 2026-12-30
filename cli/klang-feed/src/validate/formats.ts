/**
 * Level 5 by others' measure: what the validators that plugin makers use say of one bundle, on this kind of Mac. Only what
 * one says twice is told, as chance has its part in what they ask. Two things are kept apart: that a plug-in took its host
 * down with it, which a person who makes music would lose work by, and what it does otherwise than its format has it,
 * which hosts forgive every day. What couldn't be asked is said, and takes nothing from what was found of it otherwise.
 */
import type { Architecture } from '@klang-feed/package';
import { isFine, type Said, type Validator, type Validators } from '../validators.ts';
import type { Check } from './checks.ts';
import { MAC } from './macs.ts';
import type { Look } from './report.ts';
import { reason } from './web.ts';

export interface Bundle {
  /** Where it lies, and what the package calls it. */
  readonly at: string;
  readonly name: string;
  readonly format: 'AU' | 'VST3' | 'CLAP';
  readonly nativeIds: readonly string[];
}
export async function formats(bundle: Bundle, by: Validators, mac: Architecture): Promise<Look[]> {
  const its = by.asOn(mac);
  const { at, format, nativeIds } = bundle;
  /** One validator's word; or why there is none, whatever kept it from being had. */
  const ask = async (validator: Validator, look: (about: string) => Promise<Look[]>) => {
    const about = `${bundle.name}, ${validator}, ${MAC[mac]}`;
    return look(about).catch((error: unknown) => unasked(validator, about, reason(error)));
  };
  const pluginval = (where: string) =>
    ask('pluginval', (about) => byPluginval(about, (window) => its.pluginval(where, { window })));
  if (format === 'CLAP')
    return ask('clap-validator', async (about) => told(about, await agreed(() => its.clap(at))));
  if (format === 'VST3')
    return [
      ...(await ask('VST3 validator', async (about) =>
        told(about, await agreed(() => its.vst3(at))),
      )),
      ...(await pluginval(at)),
    ];
  const auval = (about: string) =>
    its.placed(at, nativeIds, async (placed) => {
      const all: Said[] = [];
      for (const id of nativeIds) all.push(await agreed(() => its.auval(id)));
      return { looks: told(about, together(all)), more: await pluginval(placed) };
    });
  // Where it can't be placed, neither can be asked.
  let more: Look[] | null = null;
  const looks = await ask('auval', async (about) => {
    const both = await auval(about);
    more = both.more;
    return both.looks;
  });
  return [
    ...looks,
    ...(more ??
      (await ask('pluginval', () =>
        Promise.reject(new Error(looks[0]?.found ?? 'it can’t be placed')),
      ))),
  ];
}
const CHECKED = {
  ...{
    auval: ['works.crashes', 'works.formats'],
    'VST3 validator': ['works.crashes', 'works.formats'],
  },
  'clap-validator': ['works.crashes', 'works.formats'],
  pluginval: ['works.crashes', 'works.formats', 'works.window'],
} as const satisfies Record<Validator, readonly Check[]>;
const unasked = (validator: Validator, about: string, found: string): Look[] =>
  CHECKED[validator].map((check) => ({ check, about, saw: 'nothing', found }));

/** A Mac without a screen has no 3D, and many a window ends its host where there is none: then it is asked without one too. */
async function byPluginval(
  about: string,
  ask: (window: boolean) => Promise<Said>,
): Promise<Look[]> {
  const check = 'works.window';
  const whole = await agreed(() => ask(true));
  if (whole.whole) return [...told(about, whole), { check, about, saw: 'right' }];
  const [why] = whole.crashes;
  const bare = await agreed(() => ask(false));
  // With its window it got no further, so what it was asked without one is what is known.
  return [
    ...told(about, bare),
    bare.whole
      ? {
          ...{ check, about, saw: 'wrong' },
          found: `with its window open: ${why}. Without one it goes on`,
        }
      : {
          ...{ check, about, saw: 'nothing' },
          found: 'it doesn’t get to its end without one either',
        },
  ];
}

const told = (about: string, { whole, crashes, faults }: Said): Look[] => [
  crashes.length
    ? { check: 'works.crashes', about, saw: 'wrong', found: some(crashes) }
    : { check: 'works.crashes', about, saw: 'right' },
  faults.length
    ? { check: 'works.formats', about, saw: 'wrong', found: some(faults) }
    : whole
      ? { check: 'works.formats', about, saw: 'right' }
      : { check: 'works.formats', about, saw: 'nothing', found: 'it ended before it was done' },
];
const MOST = 4;
const some = (all: readonly string[]) =>
  [...all.slice(0, MOST), ...(all.length > MOST ? [`and ${all.length - MOST} more`] : [])].join(
    '; ',
  );

/** What it says twice. One that is fine is asked once, and where it got to its end only once of two, a third time tells. */
async function agreed(ask: () => Promise<Said>): Promise<Said> {
  const first = await ask();
  if (isFine(first)) return first;
  const again = await ask();
  if (first.whole === again.whole) return shared(first, again);
  const third = await ask();
  return shared(first.whole === third.whole ? first : again, third);
}
function shared(one: Said, other: Said): Said {
  const both = (of: 'crashes' | 'faults') =>
    other[of].filter((each) => one[of].some((was) => sense(was) === sense(each)));
  const its = { whole: other.whole, crashes: both('crashes'), faults: both('faults') };
  // Wrong each time, and each time in other words: it is no chance that something is.
  return isFine(its) && !isFine(one) && !isFine(other) ? other : its.whole ? its : other;
}
/** The same fault counts other samples, or names other values, each time. */
const sense = (words: string) => words.replace(/[-+]?\d[\w.+-]*/g, '#');
/** Of a bundle with several plug-ins, what is wrong with any. */
const together = (all: readonly Said[]): Said => ({
  whole: all.every(({ whole }) => whole),
  crashes: [...new Set(all.flatMap(({ crashes }) => crashes))],
  faults: [...new Set(all.flatMap(({ faults }) => faults))],
});
