/**
 * Trying a plug-in in the test host (host/): one process for each, so what it does to itself is an answer. The host
 * says what it saw; what that means for a feed is for whoever asks.
 */
import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import type { Architecture } from '@klang-feed/package';
import { Wrong } from './folder.ts';

export interface Described {
  readonly format: 'AU' | 'VST3' | 'CLAP';
  readonly components: readonly {
    readonly nativeId: string;
    readonly name: string;
    readonly maker: string;
    readonly version: string;
    readonly kind: 'effect' | 'instrument' | 'midi' | null;
  }[];
}
/** Levels are in dB of full scale; −400 is silence, or no difference. */
export interface Played {
  readonly inputs: number;
  readonly outputs: number;
  /** What it says it holds the sound back by, in samples at 48 kHz. */
  readonly delay: number;
  readonly controls: readonly {
    readonly id: string;
    readonly name: string;
    readonly least: number;
    readonly most: number;
    readonly usual: number;
    readonly moves: boolean;
  }[];
  /** `broken` counts samples that are no number. */
  readonly sound: { readonly peak: number; readonly level: number; readonly broken: number };
  /** How far a second one, given the same, was from the first. */
  readonly again: number;
  readonly moved: { readonly controls: number; readonly peak: number; readonly broken: number };
  readonly state: {
    readonly problem?: string;
    readonly bytes?: number;
    /** Whether it said that it opened its settings. */
    readonly opens?: boolean;
    /** Whether they are others than a new one saves: if not, nothing of what was set is in them. */
    readonly kept?: boolean;
    /** Whether they are the same, saved again. */
    readonly same?: boolean;
    /** The controls that weren't where they had been, by what the plug-in shows of them. */
    readonly lost?: readonly string[];
    /** Where each control was when they were saved, where they were left for the next version. */
    readonly values?: Readonly<Record<string, number>>;
    /**
     * With every control moved a little: how far a second one was from it, its delay, how loud it is, and how far it is
     * from the one that saved those settings and from a new one.
     */
    readonly moved?: {
      readonly again: number;
      readonly delay: number;
      readonly peak: number;
      readonly apart: number;
      readonly changed: number;
    };
  };
}
/** A plug-in held against what the version before it left. */
export interface After {
  /** Of the sound that was left. */
  readonly channels: number;
  /** How far its own sound is from that. */
  readonly apart: number;
  /** Whether it opens the settings that were left; none: there were none. */
  readonly opens?: boolean;
  readonly values?: Readonly<Record<string, number>>;
  /** With those of every control moved a little. */
  readonly moved?: { readonly opens: boolean; readonly apart: number; readonly delay: number };
}
/** Its controls in its own words; `choices` where it says no more than a few things. */
export interface Controls {
  readonly controls: readonly {
    readonly id: string;
    readonly name: string;
    readonly least: string;
    readonly usual: string;
    readonly most: string;
    readonly now: string;
    readonly choices?: readonly string[];
  }[];
}
/** What was recorded, and what its controls said that were set for it. */
export interface Recorded {
  readonly channels: number;
  readonly frames: number;
  readonly delay: number;
  /** The presets it brings, by name. */
  readonly programs: readonly string[];
  readonly set: readonly {
    readonly id: string;
    readonly name: string;
    readonly value: number;
    readonly says: string;
  }[];
}
/**
 * `crashed` and `hung` are the plug-in's doing: the host itself ends, and says why it couldn't. None of it is evidence
 * against a plug-in that means harm: it runs in the process that answers, and could write the answer itself.
 */
export type Trial<T> =
  | { readonly how: 'answered'; readonly said: T }
  | { readonly how: 'refused' | 'crashed' | 'hung'; readonly why: string };

export class TestHost {
  readonly program: string;
  readonly longestMs: number;
  /** Which of its two kinds of code it is run as: that is the plug-in's code it loads. */
  readonly as: Architecture | null;
  constructor(program: string, longestMs = 120_000, as: Architecture | null = null) {
    this.program = program;
    this.longestMs = longestMs;
    this.as = as;
  }
  /** The kind of Mac this is. What runs in Rosetta on Apple silicon was tried on no Intel Mac. */
  mac(): Promise<Architecture> {
    return new Promise((resolve) =>
      execFile('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64'], (_, said) =>
        resolve(said.trim() === '1' ? 'arm64' : 'x86_64'),
      ),
    );
  }
  asOn = (architecture: Architecture): TestHost =>
    new TestHost(this.program, this.longestMs, architecture);
  describe(bundle: string): Promise<Trial<Described>> {
    return this.#ask(['describe', bundle]);
  }
  /** `leave`: a folder for its sound and settings, for the next version to be held against. */
  play(bundle: string, nativeId: string, leave?: string): Promise<Trial<Played>> {
    return this.#ask(['play', bundle, nativeId, ...(leave ? [leave] : [])]);
  }
  after(bundle: string, nativeId: string, left: string): Promise<Trial<After>> {
    return this.#ask(['after', bundle, nativeId, left]);
  }
  controls(bundle: string, nativeId: string): Promise<Trial<Controls>> {
    return this.#ask(['controls', bundle, nativeId]);
  }
  /** What it saves as it comes, as `settings` in the folder. */
  settings(bundle: string, nativeId: string, folder: string): Promise<Trial<object>> {
    return this.#ask(['settings', bundle, nativeId, folder]);
  }
  /** Its window, as `picture.png` in the folder. `sharp`: on a Retina screen, or refused. */
  picture(
    bundle: string,
    nativeId: string,
    folder: string,
    sharp: boolean,
  ): Promise<Trial<{ readonly scale: number }>> {
    return this.#ask(['picture', ...(sharp ? ['--sharp'] : []), bundle, nativeId, folder]);
  }
  /** Plays the sound or notes of the folder through it, and leaves what there is of an example there (host/src/record.h). */
  record(
    bundle: string,
    nativeId: string,
    folder: string,
    set: readonly string[],
  ): Promise<Trial<Recorded>> {
    return this.#ask(['record', bundle, nativeId, folder, ...set]);
  }
  #ask<T>(words: readonly string[]): Promise<Trial<T>> {
    return new Promise((resolve, reject) => {
      const limits = {
        timeout: this.longestMs,
        killSignal: 'SIGKILL',
        maxBuffer: 64 << 20,
      } as const;
      const [program, ...all] = this.as
        ? ['/usr/bin/arch', `-${this.as}`, this.program, ...words]
        : [this.program, ...words];
      execFile(program as string, all, limits, (error, stdout) => {
        if (error?.code === 'ENOENT')
          return reject(new Error(`There is no test host at ${this.program}.`));
        if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
          return resolve({ how: 'crashed', why: 'it printed without end' });
        if (error?.killed)
          return resolve({ how: 'hung', why: `no answer in ${this.longestMs / 1000} s` });
        let said: (T & { problem?: string }) | null = null;
        try {
          said = JSON.parse(stdout);
        } catch {}
        if (error?.signal || !said)
          return resolve({
            how: 'crashed',
            why: error?.signal ?? `it ended with ${error?.code ?? 0}`,
          });
        resolve(said.problem ? { how: 'refused', why: said.problem } : { how: 'answered', said });
      });
    });
  }
}

/** The test host: where `KLANG_TEST_HOST` says, or built beside this program. */
export async function testHost(): Promise<TestHost> {
  const beside = join(import.meta.dirname, '../../../host/build/klang-test-host');
  const program = process.env.KLANG_TEST_HOST ?? beside;
  await access(program).catch(() => {
    throw new Wrong(`There is no test host at ${program}. “make -C host” builds it.`);
  });
  return new TestHost(program);
}
