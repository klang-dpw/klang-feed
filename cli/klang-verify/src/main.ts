/** The command line of the verifier. */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { folderSource, httpsSource } from '@klang-feed/feed';
import { plain } from '@klang-feed/package';
import { feedAt, receiptsIn, unnamedIn, verify } from './verify.ts';

const HELP = `klang-verify: whether the plugins placed on this Mac are what their feed offers and their makers made

  klang-verify --receipts <folder>       where the installer keeps its receipts, as .json files directly in it
               --feed <https address or folder>…
               [--quick]                 without opening the makers' files again
               [--library <folder>]      another Library than your own: the folder that has Audio/Plug-Ins in it

It changes nothing. It reads the receipts an installer wrote, every plug-in they name, the feeds, and the makers' files.
It ends with 0 when all was checked and is right, 1 when something is wrong, and else 2 when
something couldn't be checked or is paused by its feed.`;

// Whoever reads it may have read enough (`| head`).
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
});
const say = (line = '') => void process.stdout.write(`${plain(line)}\n`);
/** Everything was looked at and is right; something is wrong; something couldn't be looked at. */
const [RIGHT, WRONG, UNSURE] = [0, 1, 2];
async function run(): Promise<number> {
  const { values } = parseArgs({
    options: {
      ...{ receipts: { type: 'string' }, feed: { type: 'string', multiple: true } },
      ...{ library: { type: 'string' }, quick: { type: 'boolean' } },
      help: { type: 'boolean', short: 'h' },
    },
  } as const);
  if (values.help || !values.receipts || !values.feed?.length) {
    process.stdout.write(`${HELP}\n`);
    return values.help ? RIGHT : WRONG;
  }
  const feeds = new Map<string, { root: Uint8Array; source: ReturnType<typeof folderSource> }>();
  for (const at of values.feed) {
    const source = /^https?:/.test(at) ? httpsSource(at) : folderSource(resolve(at));
    const { id, root } = await feedAt(source);
    say(`${at}: the feed ${id}`);
    feeds.set(id, { root, source });
  }
  const folder = resolve(values.receipts);
  const read = await receiptsIn(folder);
  if (!read.length) {
    say(`There are no receipts in ${folder}: they are .json files, directly in it.`);
    return UNSURE;
  }
  const library = resolve(values.library ?? join(homedir(), 'Library'));
  const receipts = read.flatMap(({ receipt }) => receipt ?? []);
  const places = { library, plugins: join(library, 'Audio/Plug-Ins') };
  const verdicts = await verify({
    ...{ receipts, places },
    ...{ feeds, made: !values.quick },
  });
  for (const { file, why } of read)
    if (why) say(`✗ ${file} is no receipt that can be read: ${why}`);
  for (const { name, version, from, wrong, unchecked, paused } of verdicts) {
    const mark = wrong.length ? '✗' : unchecked.length ? '–' : paused.length ? '!' : '✓';
    say(`${mark} ${name} ${version} (${from})`);
    for (const each of [...wrong, ...unchecked, ...paused]) say(`    ${each}`);
    if (mark === '!') say('    It is what its maker made, and what its feed offered.');
  }
  const { unnamed, unsearched } = await unnamedIn(places, receipts);
  if (unnamed.length) {
    say(
      `${unnamed.length} more plug-in${unnamed.length === 1 ? ' is' : 's are'} in ${places.plugins}, and no receipt names ${unnamed.length === 1 ? 'it' : 'them'}:`,
    );
    for (const each of unnamed) say(`    ${each}`);
  }
  for (const folder of unsearched)
    say(
      `${folder} leads to more files than are looked through, so there may be more plug-ins in it.`,
    );
  const bad =
    verdicts.filter(({ wrong }) => wrong.length).length + read.filter(({ why }) => why).length;
  const right = verdicts.filter(({ wrong }) => !wrong.length);
  const open = right.filter(({ unchecked }) => unchecked.length).length;
  const held = right.filter(({ paused }) => paused.length).length;
  say(
    `${read.length} plugin${read.length === 1 ? '' : 's'}: ${bad} with something wrong, ${open} not wholly checked, ${held} paused by ${held === 1 ? 'its' : 'their'} feed.`,
  );
  return bad ? WRONG : open || held ? UNSURE : RIGHT;
}
try {
  process.exitCode = await run();
} catch (error) {
  process.stderr.write(`${plain(error instanceof Error ? error.message : String(error))}\n`);
  process.exitCode = WRONG;
}
