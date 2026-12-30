/**
 * Level 5 by others' measure: what the validators that plugin makers use say of one bundle, on this kind of Mac. Only what
 * one says twice is told, as chance has its part in what they ask. What a person who makes music would lose work by, a
 * plug-in that takes its host down or puts out no numbers, is told apart from what it does otherwise than its format has
 * it, which hosts forgive every day. What couldn't be asked is said, and holds nothing back.
 */
import type { Architecture } from '@klang-feed/package';
import { FINE, isFine, type Said, type Validator, type Validators } from '../validators.ts';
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
    return look(about).catch((error: unknown): Look[] => [
      { check: 'works.formats', about, saw: 'nothing', found: reason(error) },
    ]);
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
      return { looks: told(about, together(all), 'works.auval'), more: await pluginval(placed) };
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
/** Broken audio, as pluginval says it: it goes through a whole mix, and through the ears of who hears it. */
const BROKEN = /\b(?:NaNs|Infs) found/;
/** A Mac without a screen has no 3D, and many a window ends its host where there is none: then it is asked without one too. */
async function byPluginval(
  about: string,
  ask: (window: boolean) => Promise<Said>,
): Promise<Look[]> {
  const whole = await agreed(() => ask(true));
  const bare = whole.whole ? whole : await agreed(() => ask(false));
  const broken = bare.faults.filter((each) => BROKEN.test(each));
  const looks = told(about, { ...bare, faults: bare.faults.filter((each) => !BROKEN.test(each)) });
  if (broken.length)
    looks.push({ check: 'works.sounds', about, saw: 'wrong', found: some(broken) });
  else if (bare.whole) looks.push({ check: 'works.sounds', about, saw: 'right' });
  // Where it doesn't get to its end without its window either, that isn't why.
  if (!bare.whole) return looks;
  const check = 'works.window';
  const [why] = [...whole.crashes, ...whole.hangs];
  if (whole.whole) looks.push({ check, about, saw: 'right' });
  else if (whole.no3d)
    looks.push({
      ...{ check, about, saw: 'wrong', outcome: 'notes' },
      found: 'it is drawn with OpenGL, which this Mac hasn’t got: nobody saw it open',
    });
  else
    looks.push({
      ...{ check, about, saw: 'wrong' },
      found: `with its window open: ${why}. Without one it goes on`,
    });
  return looks;
}

function told(
  about: string,
  { whole, crashes, hangs, faults }: Said,
  against: 'works.formats' | 'works.auval' = 'works.formats',
): Look[] {
  const one = (check: Check, wrong: readonly string[]): Look =>
    wrong.length
      ? { check, about, saw: 'wrong', found: some(wrong) }
      : { check, about, saw: 'right' };
  const cut = 'it ended before it was done';
  return [
    one('works.crashes', crashes),
    one('works.answers', hangs),
    ...(whole || faults.length
      ? [one(against, faults)]
      : [{ check: 'works.formats', about, saw: 'nothing', found: cut } as const]),
  ];
}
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
  const both = (of: 'crashes' | 'hangs' | 'faults') =>
    other[of].filter((each) => one[of].some((was) => sense(was) === sense(each)));
  const its: Said = {
    ...{ whole: other.whole, no3d: one.no3d && other.no3d },
    ...{ crashes: both('crashes'), hangs: both('hangs'), faults: both('faults') },
  };
  // Wrong each time, and each time in other words: it is no chance that something is.
  return isFine(its) && !isFine(one) && !isFine(other) ? other : its.whole ? its : other;
}
/** The same fault counts other samples, or names other values, each time. */
const sense = (words: string) => words.replace(/[-+]?\d[\w.+-]*/g, '#');
/** Of a bundle with several plug-ins, what is wrong with any. */
function together(all: readonly Said[]): Said {
  const every = (of: 'crashes' | 'hangs' | 'faults') => [...new Set(all.flatMap((one) => one[of]))];
  return {
    ...{ ...FINE, whole: all.every(({ whole }) => whole) },
    ...{ crashes: every('crashes'), hangs: every('hangs'), faults: every('faults') },
  };
}
