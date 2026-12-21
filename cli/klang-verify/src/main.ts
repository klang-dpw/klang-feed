#!/usr/bin/env node
/** The command line of the verifier. */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { folderSource, httpsSource } from '@klang-feed/feed';
import { feedAt, receiptsIn, verify } from './verify.ts';

const HELP = `klang-verify: whether the plugins placed on this Mac are what their feed offers and their makers made

  klang-verify --receipts <folder> --feed <https address or folder>…
               [--quick]                 without opening the makers' files again
               [--library <folder>]      another Library than your own

It changes nothing. It reads the receipts an installer wrote, every plug-in they name, the feeds, and the makers' files.`;

const say = (line = '') => void process.stdout.write(`${line}\n`);
async function run(): Promise<boolean> {
  const { values } = parseArgs({
    options: {
      ...{ receipts: { type: 'string' }, feed: { type: 'string', multiple: true } },
      ...{ library: { type: 'string' }, quick: { type: 'boolean' } },
      help: { type: 'boolean', short: 'h' },
    },
  } as const);
  if (values.help || !values.receipts || !values.feed?.length) {
    say(HELP);
    return values.help === true;
  }
  const feeds = new Map<string, { root: Uint8Array; source: ReturnType<typeof folderSource> }>();
  for (const at of values.feed) {
    const source = /^https?:/.test(at) ? httpsSource(at) : folderSource(resolve(at));
    const { id, root } = await feedAt(source);
    say(`${at}: the feed ${id}`);
    feeds.set(id, { root, source });
  }
  const read = await receiptsIn(resolve(values.receipts));
  const library = resolve(values.library ?? join(homedir(), 'Library'));
  const verdicts = await verify({
    receipts: read.flatMap(({ receipt }) => receipt ?? []),
    places: { library, plugins: join(library, 'Audio/Plug-Ins') },
    ...{ feeds, made: !values.quick },
  });
  for (const { file, why } of read)
    if (why) say(`✗ ${file} is no receipt that can be read: ${why}`);
  for (const { name, version, from, wrong, unchecked } of verdicts) {
    say(`${wrong.length ? '✗' : unchecked.length ? '–' : '✓'} ${name} ${version} (${from})`);
    for (const each of [...wrong, ...unchecked]) say(`    ${each}`);
  }
  const bad =
    verdicts.filter(({ wrong }) => wrong.length).length + read.filter(({ why }) => why).length;
  say(`${read.length} plugins, ${bad} with something wrong.`);
  return bad === 0;
}
try {
  process.exitCode = (await run()) ? 0 : 1;
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
