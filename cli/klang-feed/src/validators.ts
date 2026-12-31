/**
 * The validators that plugin makers use themselves, each a program of its own: pluginval, Apple's auval, Steinberg's
 * validator for VST3 and clap-validator. They run a plug-in's code as whoever asks, like the test host, and macOS knows an
 * Audio Unit only once it lies among this Mac's own. So they are for a Mac that is thrown away, and are asked only where
 * somebody says where they are. What they say is what they saw: what follows from it is for the check that asks.
 */
import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, cp, lstat, mkdir, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { Architecture } from '@klang-feed/package';
import { Wrong } from './folder.ts';
import { NotNow } from './validate/web.ts';
import { whileOpen } from './work.ts';

/** By the name a maker knows it by. */
export type Validator = 'pluginval' | 'auval' | 'VST3 validator' | 'clap-validator';
export interface Said {
  /** It asked all it had to ask. */
  readonly whole: boolean;
  /** What took its host down with it, doing what hosts do. */
  readonly crashes: readonly string[];
  /** What never came to an end. */
  readonly hangs: readonly string[];
  /** What it found wrong, in its own words. */
  readonly faults: readonly string[];
  /** Its window wants 3D, which this Mac hasn't got: how that ended says nothing of the plug-in. */
  readonly no3d: boolean;
}
export const FINE: Said = { whole: true, crashes: [], hangs: [], faults: [], no3d: false };
export const isFine = ({ whole, crashes, hangs, faults }: Said): boolean =>
  whole && !crashes.length && !hangs.length && !faults.length;

export interface ValidatorsAt {
  /** Where the programs lie that aren't macOS's own. */
  readonly folder: string;
  readonly longestMs?: number;
  /** Where macOS looks for a person's Audio Units, and what it checks them with. */
  readonly components?: string;
  readonly auval?: string;
  /** Told that there is a new Audio Unit. */
  readonly tellMacos?: () => Promise<void>;
  /** What time there is for all of them, less with each: whoever waits for the rest of a report can't wait for one that hangs. */
  readonly time?: { leftMs: number };
}
const PROGRAMS = {
  pluginval: 'pluginval',
  'VST3 validator': 'vst3-validator',
  'clap-validator': 'clap-validator',
} as const;
/** What hosts need of a plug-in, by pluginval's makers. Those above it are for a maker who looks for more. */
const STRICTNESS = '5';
const MOST_SAID = 32 << 20;

export class Validators {
  readonly #at: Required<ValidatorsAt>;
  readonly #as: Architecture | null;
  constructor(at: ValidatorsAt, as: Architecture | null = null) {
    this.#at = {
      longestMs: 180_000,
      components: join(homedir(), 'Library/Audio/Plug-Ins/Components'),
      auval: '/usr/bin/auval',
      tellMacos: startOver,
      time: { leftMs: Number.POSITIVE_INFINITY },
      ...at,
    };
    this.#as = as;
  }
  asOn = (architecture: Architecture): Validators => new Validators(this.#at, architecture);
  /** The same, with so much time for all that they are asked. */
  within = (leftMs: number): Validators =>
    new Validators({ ...this.#at, time: { leftMs } }, this.#as);

  /** `window`: with its window opened too, which takes a Mac that can draw what is in it. */
  async pluginval(bundle: string, { window }: { readonly window: boolean }): Promise<Said> {
    const words = [
      ...['--strictness-level', STRICTNESS, '--random-seed', '1', '--timeout-ms', '60000'],
      // It would ask auval and Steinberg's itself, which are asked by their own names.
      ...['--disabled-tests', 'auval,vst3 validator'],
      ...(window ? [] : ['--skip-gui-tests']),
    ];
    return ofPluginval(await this.#run('pluginval', [...words, '--validate', bundle]));
  }
  async vst3(bundle: string): Promise<Said> {
    return ofVst3(await this.#run('VST3 validator', [bundle]));
  }
  async clap(bundle: string): Promise<Said> {
    const words = ['--verbosity', 'quiet', 'validate', '--json', '--hide-output', bundle];
    return ofClap(await this.#run('clap-validator', words));
  }
  async auval(nativeId: string): Promise<Said> {
    return ofAuval(await this.#run('auval', ['-strict', '-qp', '-v', ...nativeId.split(':')]));
  }
  /** With an Audio Unit where macOS finds it, for as long as `look` takes. Never over one that lies there: that is somebody's own. */
  async placed<T>(
    bundle: string,
    nativeIds: readonly string[],
    look: (at: string) => Promise<T>,
  ): Promise<T> {
    const { components, tellMacos } = this.#at;
    const at = join(components, basename(bundle));
    // A link that leads nowhere is somebody's too.
    const isFree = await lstat(at).then(
      () => false,
      (error: NodeJS.ErrnoException) => error.code === 'ENOENT',
    );
    if (!isFree) throw new NotNow('this Mac has an Audio Unit of that name already');
    await mkdir(components, { recursive: true });
    const leave = () => rm(at, { recursive: true, force: true });
    const left = whileOpen(leave);
    try {
      await cp(bundle, at, { recursive: true, verbatimSymlinks: true });
      await tellMacos();
      if (!(await this.#isKnown(nativeIds))) throw new NotNow('macOS doesn’t list it');
      return await look(at);
    } finally {
      await leave();
      left();
    }
  }
  /** Whether macOS lists them all: it takes its seconds after a new one came. */
  async #isKnown(nativeIds: readonly string[]): Promise<boolean> {
    const names = nativeIds.map((id) =>
      id.split(':').map((code) => Buffer.from(code, 'hex').toString('latin1')),
    );
    for (let tries = 0; tries < 20; tries++) {
      const { text } = await this.#timed(this.#at.auval, ['-a']);
      if (names.every((codes) => text.includes(codes.join(' ')))) return true;
      await new Promise((later) => setTimeout(later, 1000));
    }
    return false;
  }
  async #run(validator: Validator, words: readonly string[]): Promise<Ran> {
    const { auval, folder } = this.#at;
    const program = validator === 'auval' ? auval : join(folder, PROGRAMS[validator]);
    return this.#as
      ? this.#timed('/usr/bin/arch', [`-${this.#as}`, program, ...words])
      : this.#timed(program, words);
  }
  async #timed(program: string, words: readonly string[]): Promise<Ran> {
    const { longestMs, time } = this.#at;
    if (time.leftMs < 1000) throw new NotNow(NO_TIME);
    const isShort = time.leftMs < longestMs;
    const began = performance.now();
    const ran = await run(program, words, isShort ? time.leftMs : longestMs);
    time.leftMs -= performance.now() - began;
    // That there was no time for its answer is nothing against it.
    if (ran.stopped && isShort) throw new NotNow(NO_TIME);
    return ran;
  }
}
const NO_TIME = 'there was no time left for it';

/** Those in this folder: all three, or none is asked. */
export async function validatorsIn(folder: string): Promise<Validators> {
  for (const name of Object.values(PROGRAMS))
    await access(join(folder, name), constants.X_OK).catch(() => {
      throw new Wrong(`There is no ${name} in ${folder} that can be run.`);
    });
  return new Validators({ folder });
}
/** macOS keeps a list of the Audio Units there are, and reads their folders again when whoever keeps it starts over. */
const startOver = () =>
  new Promise<void>((resolve) =>
    execFile('/usr/bin/killall', ['-9', 'AudioComponentRegistrar'], () => resolve()),
  );

/** What became of a program, and all it said. */
export interface Ran {
  readonly code: number | null;
  readonly signal: string | null;
  /** Why it was stopped from here. */
  readonly stopped: string | null;
  readonly text: string;
  /** Of that, what it answered, without what it complained of. */
  readonly out: string;
}
/** For what a program said last to come through, once it is gone. */
const GRACE_MS = 1000;
/** Runs it as the head of a group of its own, so that whatever it began ends with it. */
function run(program: string, words: readonly string[], longestMs: number): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, words, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const [all, out]: [Buffer[], Buffer[]] = [[], []];
    let bytes = 0;
    let stopped: string | null = null;
    const end = () => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {}
    };
    const left = whileOpen(end);
    const stop = (why: string) => {
      stopped ??= why;
      end();
    };
    const late = setTimeout(() => stop(`no answer in ${longestMs / 1000} s`), longestMs);
    const hear = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MOST_SAID) stop('it printed without end');
      else all.push(chunk);
    };
    child.stdout.on('data', (chunk) => {
      hear(chunk);
      out.push(chunk);
    });
    child.stderr.on('data', hear);
    child.on('error', (error) => {
      clearTimeout(late);
      left();
      reject(error);
    });
    let grace: NodeJS.Timeout | undefined;
    child.on('exit', () => {
      clearTimeout(late);
      end();
      // What it began may have left its group, and holds open what it wrote to: nobody waits for that.
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, GRACE_MS);
    });
    child.on('close', (code, signal) => {
      clearTimeout(grace);
      left();
      const [text, answer] = [all, out].map((one) => Buffer.concat(one).toString('utf8'));
      resolve({ code, signal, stopped, text: text ?? '', out: answer ?? '' });
    });
  });
}

const linesOf = (text: string) => text.split(/\r?\n/).map((line) => line.trim());
const cut = (why: string): Said => ({ ...FINE, whole: false, crashes: [why] });
const hung = (why: string): Said => ({ ...FINE, whole: false, hangs: [why] });
const each = (all: readonly string[]) => [...new Set(all)];
/** What it is where something ended it before it was done; null: nothing did. */
const cutOff = ({ signal, stopped }: Ran, at = ''): Said | null =>
  stopped ? hung(`${stopped}${at}`) : signal ? cut(`${signal}${at}`) : null;
/** One that didn't end well has something against the plug-in, also where nobody can read what. */
const faulted = ({ code }: Ran, faults: readonly string[]): Said => ({
  ...FINE,
  faults: code === 0 ? [] : faults.length ? each(faults) : [`it ended with ${code}`],
});

export function ofPluginval(ran: Ran): Said {
  const lines = linesOf(ran.text);
  // It catches the plug-in's crash itself, and says which it was before it goes.
  const caught = lines
    .map((line) =>
      /^pluginval received (.+?),? exiting immediately|^\*\*\* FAILED: (.+)$/.exec(line),
    )
    .find(Boolean);
  const during = lines.findLast((line) => line.startsWith('Starting tests in: '));
  const at = during ? ` in “${testOf(during)}”` : '';
  const [, crash, late] = caught ?? [];
  const ended =
    cutOff(ran, at) ?? (crash ? cut(`${crash}${at}`) : late ? hung(`${late}${at}`) : null);
  if (ended) return { ...ended, no3d: NO_3D.test(ran.text) };
  let test = '';
  const faults: string[] = [];
  for (const line of lines) {
    if (line.startsWith('Starting tests in: ')) test = testOf(line);
    const failed = /^!!! Test \d+ failed:? ?(.*)$/.exec(line);
    if (failed) faults.push(`${test}: ${failed[1] || 'failed'}`);
  }
  return faulted(ran, faults);
}
/** As the frameworks that draw with it say it. */
const NO_3D = /(?:create|creating|make|get) (?:an? |the )?(?:OpenGL|GL) context/i;
const testOf = (line: string) =>
  line
    .replace(/^Starting tests in: (?:pluginval \/ )?/, '')
    .replace(/(?: for plugins located in: .*)?\.*$/, '');

export function ofAuval(ran: Ran): Said {
  const ended = cutOff(ran);
  if (ended) return ended;
  return faulted(
    ran,
    linesOf(ran.text).flatMap((line) => /^(?:FATAL )?ERROR: (.+)$/.exec(line)?.[1] ?? []),
  );
}
/** Its last test plays at every rate that anybody works at, up to 384 kHz, and then at some that nobody does. */
const isPastRates = (text: string) =>
  text.slice(text.lastIndexOf('[Process Format]')).includes('384000 Hz - processed successfully');
export function ofVst3(ran: Ran): Said {
  const ended = cutOff(ran);
  if (ended)
    return ended.crashes.length && isPastRates(ran.text)
      ? { ...ended, crashes: [], faults: [`${ran.signal} at a sample rate that nobody works at`] }
      : ended;
  const lines = linesOf(ran.text);
  // It counts at its end. One without that never got there, whatever number it left.
  const isWhole = lines.some((line) => /^Result: \d+ tests passed/.test(line));
  if (!isWhole) return early(ran);
  return faulted(
    ran,
    lines.flatMap((line) => /^ERROR: (.+)$/.exec(line)?.[1] ?? []),
  );
}
/** It gave up by itself: a fault of somebody's, and no crash. */
const early = ({ code }: Ran): Said => ({
  ...FINE,
  faults: [`it ended with ${code} before it was done`],
});
interface ClapResult {
  readonly test: Readonly<Record<string, { readonly test?: string } | undefined>>;
  readonly status: { readonly code: string; readonly details?: string | null };
}
/** Tests of what no host does: settings made of random bytes, and sample rates such as 1234.57 Hz. */
const NO_HOST = /^(?:state-invalid|process-varying-sample-rates)/;
/** Two of its tests write to the same file at the same time, and the later one ends over it. */
const ITS_OWN = /\bbug in the validator\b/;
/** Each of its tests is a process of its own, so one that crashes takes none of the others with it. */
export function ofClap(ran: Ran): Said {
  const ended = cutOff(ran);
  if (ended) return ended;
  const all = resultsIn(ran.out);
  if (!all) return early(ran);
  const those = (code: string) =>
    all
      .filter(({ status }) => status.code === code && !ITS_OWN.test(status.details ?? ''))
      .map(({ test, status }) => {
        const name = Object.values(test)[0]?.test ?? 'a test';
        const why = status.details?.split('\n')[0]?.trim();
        return why ? `${name}: ${why}` : name;
      });
  const crashed = those('crashed');
  return {
    ...FINE,
    crashes: crashed.filter((each) => !NO_HOST.test(each)),
    faults: [...crashed.filter((each) => NO_HOST.test(each)), ...those('failed')],
  };
}
/** Its answer is the last JSON there is that has results: a plug-in may print something before it, and as it goes. */
function resultsIn(out: string): readonly ClapResult[] | null {
  const text = `\n${out}`;
  for (let at = text.lastIndexOf('\n{'); at >= 0; at = at ? text.lastIndexOf('\n{', at - 1) : -1) {
    // It is written over many lines, with its last brace at the start of one.
    const last = text.indexOf('\n}', at);
    try {
      const { results } = JSON.parse(text.slice(at + 1, last < 0 ? undefined : last + 2));
      if (Array.isArray(results)) return results;
    } catch {}
  }
  return null;
}
