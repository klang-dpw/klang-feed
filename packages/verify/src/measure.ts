/** What a plug-in's bundle is, by its own files: for whoever writes a package, and whoever checks one. */
import { lstat, readdir, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { type Architecture, byVersion, type Format } from '@klang-feed/package';
import { ContentsProblem } from './problem.ts';
import { slicesOf } from './program.ts';
import { run } from './run.ts';

export interface Measured {
  /** Its folder's name. */
  readonly name: string;
  readonly format: Format;
  readonly architectures: readonly Architecture[];
  /** The oldest macOS it says that it runs on, by its list and by its code. */
  readonly minimumMacos: string | null;
  /** All its files together. */
  readonly bytes: number;
  readonly reportedVersion: string | null;
}
const FORMAT_OF: Record<string, Format> = { '.component': 'AU', '.vst3': 'VST3', '.clap': 'CLAP' };
export const formatOf = (name: string): Format | null => FORMAT_OF[extname(name)] ?? null;

/**
 * Its Info.plist, as macOS reads it: not the plain names alone. `Info-macos.plist` goes before `Info.plist`, a name
 * that ends in `-macos` or `~…` before the plain one, and an old name stands in for a missing one. No plug-in needs any
 * of that, and one that has it is another plug-in to macOS than to whoever reads the plain names.
 */
async function listOf(bundle: string): Promise<string> {
  const contents = join(bundle, 'Contents');
  const names = await readdir(contents).catch(() => []);
  const list = join(contents, 'Info.plist');
  const { out } = await run('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', list]);
  if (names.some((name) => /^info[-~].*\.plist$/i.test(name)) || TWICE.test(out))
    throw new ContentsProblem(
      'unclear',
      `${basename(bundle)} says one thing to macOS and another to who reads its Info.plist.`,
    );
  return list;
}
const TWICE =
  /<key>(?:NSExecutable|(?:CFBundleExecutable|AudioComponents|LSMinimumSystemVersion|CFBundleShortVersionString|CFBundleVersion)[-~][^<]*)<\/key>/;
/** One value of it, as text and to the letter; null: there is none. */
async function told(bundle: string, key: string): Promise<string | null> {
  const list = await listOf(bundle);
  const { code, out } = await run('/usr/bin/plutil', ['-extract', key, 'raw', '-n', list]);
  return code === 0 && out ? out : null;
}
/** Its program. One that doesn't say has it under its own name. */
export async function programOf(bundle: string): Promise<string | null> {
  const name = (await told(bundle, 'CFBundleExecutable')) ?? basename(bundle, extname(bundle));
  if (name.includes('/')) return null;
  const at = join(bundle, 'Contents/MacOS', name);
  return (await stat(at).catch(() => null))?.isFile() ? at : null;
}
/**
 * The Audio Units a bundle has for a DAW, each its three codes (`aufx`, `Abcd`, `Wxyz`), as its own list says, which
 * every DAW goes by. Null: it has none that can be read. A CLAP and a VST3 say theirs only when they are run.
 */
export async function audioUnitsOf(bundle: string): Promise<readonly string[][] | null> {
  const list = await listOf(bundle);
  const { code, out } = await run('/usr/bin/plutil', [
    ...['-extract', 'AudioComponents', 'json', '-o', '-', list],
  ]);
  if (code !== 0) return null;
  const listed: unknown = JSON.parse(out);
  if (!Array.isArray(listed) || !listed.length) return null;
  const codes = listed.map((each: Record<string, unknown> | null) =>
    [each?.type, each?.subtype, each?.manufacturer].map(String),
  );
  // A code is four bytes. Anything else is read by each DAW in its own way.
  return codes.flat().some((each) => Buffer.byteLength(each) !== 4) ? null : codes;
}

export async function measure(bundle: string): Promise<Measured> {
  const name = basename(bundle).normalize('NFC');
  const format = formatOf(name);
  if (!format) throw new ContentsProblem('missing', `${name} is no plug-in’s bundle.`);
  const program = await programOf(bundle);
  const slices = program ? await slicesOf(program) : [];
  const [listed, short, full] = await Promise.all(
    ['LSMinimumSystemVersion', 'CFBundleShortVersionString', 'CFBundleVersion'].map((key) =>
      told(bundle, key),
    ),
  );
  // The code for Apple silicon says 11 at least, as there is nothing older: the older of the two is what counts.
  const [oldest = null] = slices.flatMap((each) => each.minimumMacos ?? []).sort(byVersion);
  // Written as the code's is: 10.15, and not 10.15.0.
  const asList = /^\d{1,6}(\.\d{1,6}){0,2}$/.test(listed ?? '')
    ? (listed as string).replace(/^(\d+\.\d+)\.0$/, '$1')
    : null;
  let bytes = 0;
  for (const each of await readdir(bundle, { withFileTypes: true, recursive: true }))
    if (each.isFile()) bytes += (await lstat(join(each.parentPath, each.name))).size;
  return {
    ...{ name, format, architectures: slices.map(({ architecture }) => architecture), bytes },
    minimumMacos:
      [oldest, asList]
        .filter((each) => each !== null)
        .sort(byVersion)
        .at(-1) ?? null,
    reportedVersion: short ?? full ?? null,
  };
}
