/** macOS's own tools, by their full path, with nothing of this process's surroundings but a place for their work. */
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';

export interface Answer {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}
export interface RunOptions {
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs?: number;
  /** What it reads. Nothing at all where that isn't given: a tool that asks gets no answer. */
  readonly input?: string | undefined;
}
const MOST_SAID = 8 * 1024 * 1024;

export function run(tool: string, args: readonly string[], o: RunOptions = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, {
      stdio: [o.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TMPDIR: tmpdir() },
      // A group of its own, so that what it starts ends with it.
      detached: true,
    });
    const said = { out: '', err: '' };
    let stopped: Error | null = null;
    const stop = (why: Error) => {
      stopped ??= why;
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        // It ended by itself.
      }
    };
    const given = () => stop(o.signal?.reason ?? new Error('Stopped'));
    const timer = setTimeout(
      () => stop(new Error(`${tool} took too long.`)),
      o.timeoutMs ?? 15 * 60_000,
    );
    o.signal?.addEventListener('abort', given, { once: true });
    if (o.signal?.aborted) given();
    for (const name of ['out', 'err'] as const)
      child[`std${name}`]?.setEncoding('utf8').on('data', (text: string) => {
        said[name] += text;
        if (said[name].length > MOST_SAID) stop(new Error(`${tool} says too much.`));
      });
    // One that doesn't read what it is given ends by itself, and says so by its code.
    child.stdin?.on('error', () => undefined).end(o.input);
    const ended = () => {
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', given);
    };
    child.on('error', (error) => {
      ended();
      reject(error);
    });
    child.on('close', (code) => {
      ended();
      if (stopped) reject(stopped);
      else resolve({ code: code ?? -1, ...said });
    });
  });
}
/** One that must answer well: what it wrote. */
export async function must(
  tool: string,
  args: readonly string[],
  o: RunOptions = {},
): Promise<string> {
  const { code, out, err } = await run(tool, args, o);
  if (code !== 0) throw new Error(`${tool} ended with ${code}: ${err.trim().slice(-500)}`);
  return out;
}
