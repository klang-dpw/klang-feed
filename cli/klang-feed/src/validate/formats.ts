/**
 * Level 5 by others' measure: what the validators that plugin makers use say of one bundle, on this kind of Mac. Only what
 * one says twice is told, as chance has its part in what they ask. Two things are kept apart: that a plug-in took its host
 * down with it, which a person who makes music would lose work by, and what it does otherwise than its format has it,
 * which hosts forgive every day.
 */
import type { Architecture } from '@klang-feed/package';
import { isFine, type Said, type Validator, type Validators } from '../validators.ts';
import type { Check } from './checks.ts';
import { MAC } from './macs.ts';
import type { Look } from './report.ts';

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
  if (format === 'CLAP')
    return told(bundle, 'clap-validator', mac, await twice(() => its.clap(at)));
  if (format === 'VST3')
    return [
      ...told(bundle, 'VST3 validator', mac, await twice(() => its.vst3(at))),
      ...(await byPluginval(bundle, at, its, mac)),
    ];
  const looks: Look[] = [];
  const why = await its.placed(at, nativeIds, async (placed) => {
    const all: Said[] = [];
    for (const id of nativeIds) all.push(await twice(() => its.auval(id)));
    looks.push(...told(bundle, 'auval', mac, together(all)));
    looks.push(...(await byPluginval(bundle, placed, its, mac)));
  });
  // What couldn't be asked is said, and is no pass.
  return why === null
    ? looks
    : (['auval', 'pluginval'] as const).flatMap((each) =>
        BOTH.map(
          (check): Look => ({
            ...{ check, about: aboutOf(bundle, each, mac), saw: 'nothing', found: why },
          }),
        ),
      );
}
const BOTH = ['works.crashes', 'works.formats'] as const satisfies readonly Check[];
const aboutOf = ({ name }: Bundle, by: Validator, mac: Architecture) =>
  `${name}, ${by}, ${MAC[mac]}`;

/** A Mac without a screen has no 3D, and many a window ends its host where there is none: so it is asked without one too. */
async function byPluginval(
  bundle: Bundle,
  at: string,
  its: Validators,
  mac: Architecture,
): Promise<Look[]> {
  const about = aboutOf(bundle, 'pluginval', mac);
  const whole = await twice(() => its.pluginval(at, { window: true }));
  const bare = isFine(whole) ? whole : await twice(() => its.pluginval(at, { window: false }));
  const only = whole.ended !== null && bare.ended === null ? whole.ended : null;
  const opened: Look =
    only === null
      ? { check: 'works.window', about, saw: 'right' }
      : {
          ...{ check: 'works.window', about, saw: 'wrong' },
          found: `with its window open it ended: ${only}. Without one it doesn’t`,
        };
  // With the window it got no further, so what it was asked without one is what is known.
  return [...told(bundle, 'pluginval', mac, only === null ? whole : bare), opened];
}

function told(bundle: Bundle, by: Validator, mac: Architecture, { ended, faults }: Said): Look[] {
  const about = aboutOf(bundle, by, mac);
  return [
    ended === null
      ? { check: 'works.crashes', about, saw: 'right' }
      : { check: 'works.crashes', about, saw: 'wrong', found: ended },
    faults.length
      ? { check: 'works.formats', about, saw: 'wrong', found: some(faults) }
      : ended === null
        ? { check: 'works.formats', about, saw: 'right' }
        : { check: 'works.formats', about, saw: 'nothing', found: 'it ended before it was done' },
  ];
}
const MOST = 4;
const some = (all: readonly string[]) =>
  [...all.slice(0, MOST), ...(all.length > MOST ? [`and ${all.length - MOST} more`] : [])].join(
    '; ',
  );

/** What it says both times. One that found nothing is asked once. */
async function twice(ask: () => Promise<Said>): Promise<Said> {
  const first = await ask();
  if (isFine(first)) return first;
  const again = await ask();
  return {
    ended: first.ended !== null && again.ended !== null ? again.ended : null,
    // Where one of them never got that far, the other's word is all there is.
    faults:
      first.ended !== null || again.ended !== null
        ? [...first.faults, ...again.faults].filter((each, at, all) => all.indexOf(each) === at)
        : first.faults.filter((each) => again.faults.includes(each)),
  };
}
/** Of a bundle with several plug-ins, what is wrong with any. */
const together = (all: readonly Said[]): Said => ({
  ended: all.map(({ ended }) => ended).find((each) => each !== null) ?? null,
  faults: [...new Set(all.flatMap(({ faults }) => faults))],
});
