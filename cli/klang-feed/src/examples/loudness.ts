/** How loud a person hears sound: ITU-R BS.1770-4, integrated, at 48 kHz. */
import { RATE, type Sound } from './sound.ts';

/** The two filters of the recommendation, for 48 kHz: the head in the sound's way, and how little the lowest are heard. */
const HEAD = [
  1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585,
] as const;
const LOW = [1, -2, 1, -1.99004745483398, 0.99007225036621] as const;
const STEP = RATE / 10;
const STEPS_IN_BLOCK = 4;
const lufs = (power: number) => -0.691 + 10 * Math.log10(power);
const powerAt = (loudness: number) => 10 ** ((loudness + 0.691) / 10);
const mean = (all: readonly number[]) => all.reduce((sum, one) => sum + one, 0) / all.length;

/** In LUFS; null where it is too short or too quiet to say. */
export function loudness({ samples, channels }: Sound): number | null {
  const frames = samples.length / channels;
  const steps = Math.floor(frames / STEP);
  const powers = new Array<number>(steps).fill(0);
  for (let channel = 0; channel < channels; channel++) {
    const [head, low] = [filter(HEAD), filter(LOW)];
    for (let frame = 0; frame < steps * STEP; frame++) {
      const heard = low(head(samples[frame * channels + channel] as number));
      powers[Math.floor(frame / STEP)] =
        (powers[Math.floor(frame / STEP)] as number) + (heard * heard) / STEP;
    }
  }
  const blocks = powers
    .slice(STEPS_IN_BLOCK - 1)
    .map((_, index) => mean(powers.slice(index, index + STEPS_IN_BLOCK)));
  const audible = blocks.filter((power) => power > powerAt(-70));
  if (!audible.length) return null;
  const gate = powerAt(lufs(mean(audible)) - 10);
  return lufs(mean(audible.filter((power) => power > gate)));
}
function filter([b0, b1, b2, a1, a2]: readonly [number, number, number, number, number]) {
  let [one, two] = [0, 0];
  return (value: number) => {
    const out = b0 * value + one;
    one = b1 * value - a1 * out + two;
    two = b2 * value - a2 * out;
    return out;
  };
}
