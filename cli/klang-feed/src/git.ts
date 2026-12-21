/** Git, as a clone elsewhere would see a feed's folder: without what this one replaced. */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { FeedFolder } from './folder.ts';

const exec = promisify(execFile);
export const gitIn =
  ({ path }: FeedFolder) =>
  async (...args: string[]): Promise<string> =>
    (
      await exec('git', ['--no-replace-objects', '-C', path, ...args], { encoding: 'utf8' })
    ).stdout.trim();
