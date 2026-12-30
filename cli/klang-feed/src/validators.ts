/**
 * The validators that plugin makers use themselves, each a program of its own: pluginval, Apple's auval, Steinberg's
 * validator for VST3 and clap-validator. They run a plug-in's code as whoever asks, like the test host, and macOS knows an
 * Audio Unit only once it lies among this Mac's own. So they are for a Mac that is thrown away, and are asked only where
 * somebody says where they are. What they say is what they saw: what follows from it is for the check that asks.
 */
import { execFile, spawn } from 'node:child_process';
import { access, cp, mkdir, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import type { Architecture } from '@klang-feed/package';
import { Wrong } from './folder.ts';

/** By the name a maker knows it by. */
export type Validator = 'pluginval' | 'auval' | 'VST3 validator' | 'clap-validator';
/** `ended`: what made it crash or never answer; null: it came to its end. `faults`: what it found wrong, in its own words. */
export interface Said {
  readonly ended: string | null;
  readonly faults: readonly string[];
}
export const isFine = ({ ended, faults }: Said): boolean => ended === null && !faults.length;
/** Null: it couldn't be asked, and `why` says so. */
export type Answer = { readonly said: Said } | { readonly said: null; readonly why: string };

export interface ValidatorsAt {
  /** Where the programs lie that aren't macOS's own. */
  readonly folder: string;
  readonly longestMs?: number;
  /** Where macOS looks for a person's Audio Units, and what it checks them with. */
  readonly components?: string;
  readonly auval?: string;
  /** Told that there is a new Audio Unit. */
  readonly tellMacos?: () => Promise<void>;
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
      longestMs: 300_000,
      components: join(homedir(), 'Library/Audio/Plug-Ins/Components'),
      auval: '/usr/bin/auval',
      tellMacos: startOver,
      ...at,
    };
    this.#as = as;
  }
  asOn = (architecture: Architecture): Validators => new Validators(this.#at, architecture);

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
  /**
   * With an Audio Unit where macOS finds it, for as long as `look` takes. Never over one that lies there: that is
   * somebody's own. Answers with why it couldn't be.
   */
  async placed(
    bundle: string,
    nativeIds: readonly string[],
    look: (at: string) => Promise<void>,
  ): Promise<string | null> {
    const { components, tellMacos } = this.#at;
    const at = join(components, basename(bundle));
    if (await stat(at).catch(() => null)) return 'this Mac has an Audio Unit of that name already';
    await mkdir(components, { recursive: true });
    try {
      await cp(bundle, at, { recursive: true, verbatimSymlinks: true });
      await tellMacos();
      if (!(await this.#isKnown(nativeIds))) return 'macOS doesn’t list it';
      await look(at);
      return null;
    } finally {
      await rm(at, { recursive: true, force: true });
    }
  }
  /** Whether macOS lists them all: it takes its seconds after a new one came. */
  async #isKnown(nativeIds: readonly string[]): Promise<boolean> {
    const names = nativeIds.map((id) =>
      id.split(':').map((code) => Buffer.from(code, 'hex').toString('latin1')),
    );
    for (let tries = 0; tries < 20; tries++) {
      const { text } = await run(this.#at.auval, ['-a'], 60_000);
      if (names.every((codes) => text.includes(codes.join(' ')))) return true;
      await new Promise((later) => setTimeout(later, 1000));
    }
    return false;
  }
  #run(validator: Validator, words: readonly string[]): Promise<Ran> {
    const { auval, folder, longestMs } = this.#at;
    const program = validator === 'auval' ? auval : join(folder, PROGRAMS[validator]);
    return this.#as
      ? run('/usr/bin/arch', [`-${this.#as}`, program, ...words], longestMs)
      : run(program, words, longestMs);
  }
}

/** Those in this folder: all three, or none is asked. */
export async function validatorsIn(folder: string): Promise<Validators> {
  for (const name of Object.values(PROGRAMS))
    await access(join(folder, name)).catch(() => {
      throw new Wrong(`There is no ${name} in ${folder}.`);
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
}
/** Runs it as the head of a group of its own, so that whatever it began ends with it. */
function run(program: string, words: readonly string[], longestMs: number): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(program, words, { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const said: Buffer[] = [];
    let bytes = 0;
    let stopped: string | null = null;
    const stop = (why: string | null) => {
      stopped ??= why;
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {}
    };
    const late = setTimeout(() => stop(`no answer in ${longestMs / 1000} s`), longestMs);
    const hear = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MOST_SAID) stop('it printed without end');
      else said.push(chunk);
    };
    child.stdout.on('data', hear);
    child.stderr.on('data', hear);
    child.on('error', (error) => {
      clearTimeout(late);
      reject(error);
    });
    // Before what it said ends, as something it began may hold that open.
    child.on('exit', () => stop(null));
    child.on('close', (code, signal) => {
      clearTimeout(late);
      resolve({ code, signal, stopped, text: Buffer.concat(said).toString('utf8') });
    });
  });
}

const linesOf = (text: string) => text.split(/\r?\n/).map((line) => line.trim());
const each = (all: readonly string[]) => [...new Set(all)];
/** What ended it before it was done; null: nothing did. */
const cutOff = ({ signal, stopped }: Ran) => stopped ?? signal;
/** One that didn't end well has something against the plug-in, also where nobody can read what. */
const faulted = ({ code }: Ran, faults: readonly string[]): Said => ({
  ended: null,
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
  const ended = cutOff(ran) ?? caught?.[1] ?? caught?.[2] ?? null;
  if (ended) return { ended: `${ended}${at}`, faults: [] };
  let test = '';
  const faults: string[] = [];
  for (const line of lines) {
    if (line.startsWith('Starting tests in: ')) test = testOf(line);
    const failed = /^!!! Test \d+ failed:? ?(.*)$/.exec(line);
    if (failed) faults.push(`${test}: ${failed[1] || 'failed'}`);
  }
  return faulted(ran, faults);
}
const testOf = (line: string) =>
  line
    .replace(/^Starting tests in: (?:pluginval \/ )?/, '')
    .replace(/(?: for plugins located in: .*)?\.*$/, '');

export function ofAuval(ran: Ran): Said {
  const ended = cutOff(ran);
  if (ended) return { ended, faults: [] };
  return faulted(
    ran,
    linesOf(ran.text).flatMap((line) => /^(?:FATAL )?ERROR: (.+)$/.exec(line)?.[1] ?? []),
  );
}
export function ofVst3(ran: Ran): Said {
  const lines = linesOf(ran.text);
  // It counts at its end. One without that never got there, whatever number it left.
  const isWhole = lines.some((line) => /^Result: \d+ tests passed/.test(line));
  const ended = cutOff(ran) ?? (isWhole ? null : `it ended with ${ran.code} before it was done`);
  if (ended) return { ended, faults: [] };
  return faulted(
    ran,
    lines.flatMap((line) => /^ERROR: (.+)$/.exec(line)?.[1] ?? []),
  );
}
interface ClapResult {
  readonly test: Readonly<Record<string, { readonly test?: string } | undefined>>;
  readonly status: { readonly code: string; readonly details?: string | null };
}
/** Each of its tests is a process of its own, so one that crashes takes none of the others with it. */
export function ofClap(ran: Ran): Said {
  const all = resultsIn(ran.text);
  const ended = cutOff(ran) ?? (all ? null : `it ended with ${ran.code} before it was done`);
  if (ended || !all) return { ended, faults: [] };
  const those = (code: string) =>
    all
      .filter(({ status }) => status.code === code)
      .map(({ test, status }) => {
        const name = Object.values(test)[0]?.test ?? 'a test';
        const why = status.details?.split('\n')[0]?.trim();
        return why ? `${name}: ${why}` : name;
      });
  const crashed = those('crashed');
  return { ended: crashed.length ? crashed.join('; ') : null, faults: those('failed') };
}
/** Its answer is the last JSON there is, as a plug-in may have printed something before. */
function resultsIn(text: string): readonly ClapResult[] | null {
  for (let at = text.lastIndexOf('\n{'); ; at = text.lastIndexOf('\n{', at - 1)) {
    try {
      const { results } = JSON.parse(text.slice(at + 1));
      if (Array.isArray(results)) return results;
    } catch {}
    if (at < 0) return null;
  }
}
