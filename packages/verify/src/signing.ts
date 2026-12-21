/**
 * Whose code a bundle is, as macOS says it. Apple's own `codesign` is asked, and nothing of the bundle's is run. What a
 * package says of itself is only ever held against what is measured here.
 */
import { randomUUID, X509Certificate } from 'node:crypto';
import { chmod, lstat, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import type { Architecture, Placing, ReadyMade } from '@klang-feed/package';
import type { Ready } from './contents.ts';
import { programOf } from './measure.ts';
import { ContentsProblem } from './problem.ts';
import { slicesOf } from './program.ts';
import { must, run } from './run.ts';

type Said = ReadyMade['signing'][number];
export interface Signing extends Pick<Said, 'level' | 'sealed' | 'team'> {
  /** Whose Developer ID it is, as Apple knows them. */
  readonly name: string | null;
}
/** A bundle's signing on one kind of Mac, as a receipt keeps it. */
export interface Signed extends Signing {
  readonly bundle: string;
}
const UNSIGNED: Signing = { level: 'none', sealed: false, team: null, name: null };

/** A certificate Apple gave a developer to sign with outside the App Store. */
const DEVELOPER_ID = 'anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13]';
const TEAM = /^[A-Z0-9]{10}$/;
const developerIdOf = (team: string) =>
  `${DEVELOPER_ID} and certificate leaf[subject.OU] = "${team}"`;
const codesign = (args: readonly string[]) =>
  run('/usr/bin/codesign', args, { timeoutMs: 120_000 });

/** For which processors a bundle has code. */
export const architecturesOf = async (bundle: string): Promise<Architecture[]> => {
  const program = await programOf(bundle);
  return program ? (await slicesOf(program)).map(({ architecture }) => architecture) : [];
};

/**
 * How a bundle is signed for one processor. One file can hold signed code for one of them alone: the linker signs for
 * Apple silicon by itself, and never for Intel. Whose it is, is never said of one processor's code alone: it is a
 * maker's where all of its code is.
 */
export async function signingOf(bundle: string, architecture: Architecture): Promise<Signing> {
  const ask = (...args: string[]) => codesign([...args, '--architecture', architecture, bundle]);
  const [{ shown, maker }, whole, notarized] = await Promise.all([
    aside(async (folder) => {
      const into = join(folder, 'certificate');
      const shown = await ask('--display', `--extract-certificates=${into}`);
      // Its own comes first, then who vouches for it. A signature made ad hoc has none.
      const own = await readFile(`${into}0`).catch(() => null);
      return { shown, maker: own && makerOf(own) };
    }),
    ask('--verify', '--strict', '--deep'),
    ask('--verify', '--check-notarization', '-R=notarized'),
  ]);
  if (/code object is not signed at all/.test(shown.err)) return UNSIGNED;
  if (shown.code !== 0) throw new Error(`codesign did not say how ${basename(bundle)} is signed.`);
  const sealed = whole.code === 0;
  const all = maker && (await allOfItIs(bundle, developerIdOf(maker.team)));
  if (!maker || !all?.fits)
    return { ...UNSIGNED, level: 'ad-hoc', sealed: sealed && (all?.sealed ?? true) };
  return {
    level: notarized.code === 0 ? 'notarized' : 'developer-id',
    sealed: sealed && all.sealed,
    ...maker,
  };
}
/**
 * Who a certificate is: the team and the name Apple gave them with it. Never read from what codesign prints: that begins
 * with the bundle's own words, its program's name among them, and a sender can write another maker's lines into those.
 */
export function makerOf(certificate: Uint8Array): { team: string; name: string } | null {
  const { CN, OU } = new X509Certificate(certificate).toLegacyObject().subject;
  const said = /^Developer ID Application: (.+) \(([A-Z0-9]{10})\)$/.exec(String(CN));
  const [, name, team] = said ?? [];
  return name && team && team === OU ? { team, name } : null;
}
/**
 * Whether all the code of a bundle fits a requirement, whatever processor it is for, and all of it is as it was signed
 * (`sealed`). A Mac can run code of kinds nobody asked about (`x86_64h` before `x86_64`), and anybody can add some to a
 * maker's program, whose own code then still has the maker's signature.
 */
export async function allOfItIs(bundle: string, requirement: string) {
  const ask = (...args: string[]) =>
    codesign(['--verify', ...args, '--all-architectures', `-R=${requirement}`, bundle]);
  const [own, whole] = await Promise.all([
    // Whose code it is stays true when a file beside it was added or changed.
    ask('--ignore-resources'),
    ask('--strict', '--deep'),
  ]);
  return { fits: own.code === 0, sealed: whole.code === 0 };
}

const TRUST = { none: 0, 'ad-hoc': 1, 'developer-id': 2, notarized: 3 } as const;
/** Whether code is signed less well than was said of it; null: it isn't. */
export function fallsShort(
  said: Pick<Said, 'level' | 'sealed' | 'team'>,
  is: Pick<Signing, 'level' | 'sealed' | 'team'>,
): 'otherwise' | 'unconfirmed' | null {
  if ((said.sealed && !is.sealed) || (said.team !== null && is.team !== said.team))
    return 'otherwise';
  if (TRUST[is.level] >= TRUST[said.level]) return null;
  // Apple is asked whether it notarized it, and can't be asked offline: that is no fault of the maker's.
  return said.level === 'notarized' && is.level === 'developer-id' ? 'unconfirmed' : 'otherwise';
}
/**
 * Whether what lies ready is signed as its package says, measured for every processor the package speaks of and the
 * code is for: a DAW may run either kind. Signed less well, by another team, or changed since, it is refused
 * (`signed-otherwise`). `signer`: the team that signed the package itself, if any did, whose every bundle then is.
 * Answers with what is true on this kind of Mac, for the receipt.
 */
export async function asPackageSays(
  { way, files }: Placing,
  ready: readonly Ready[],
  here: Architecture,
  signer: string | null,
): Promise<Signed[]> {
  const mine: Signed[] = [];
  for (const said of way.signing) {
    const at = ready.find(({ root, from }) => root === 'plugins' && basename(from) === said.bundle);
    const has = at ? await architecturesOf(at.from) : [];
    for (const each of said.for) {
      // Said of the code in another file, for the other kind of Mac alone, and not looked at here.
      if (!has.includes(each) && !files.some((file) => file.for.includes(each))) continue;
      const is = at && has.includes(each) ? await signingOf(at.from, each) : UNSIGNED;
      const falls = fallsShort(said, is);
      if (falls === 'unconfirmed')
        throw new ContentsProblem(
          'unconfirmed',
          `Apple didn’t confirm that ${said.bundle} is notarized, as its package says.`,
        );
      if (falls)
        throw new ContentsProblem(
          'signed-otherwise',
          `${said.bundle} isn’t signed as its package says.`,
        );
      if (each === here) mine.push({ bundle: said.bundle, ...is });
    }
  }
  for (const { root, from } of ready) {
    const bundle = basename(from);
    if (root !== 'plugins' || signer === null) continue;
    if (mine.find((each) => each.bundle === bundle)?.team !== signer)
      throw new ContentsProblem(
        'signed-otherwise',
        `${bundle} isn’t signed by who signed its package.`,
      );
  }
  return mine;
}
/**
 * Marks bundles as come from the internet, as a browser would: macOS then checks with Apple, also later, that their
 * maker's Developer ID still stands. For what Apple notarized alone, which it lets through without a word. `by` is the
 * installer's name.
 */
export async function markAsDownloaded(
  bundles: readonly string[],
  by: string,
  now = Date.now(),
): Promise<void> {
  const mark = `0081;${Math.floor(now / 1000).toString(16)};${by.replaceAll(';', ' ')};`;
  // Each one itself, and never what a link leads to (`-s`).
  for (const bundle of bundles)
    await writable(bundle, () =>
      must('/usr/bin/xattr', ['-w', '-r', '-s', 'com.apple.quarantine', mark, bundle]),
    );
}
/** Makes all of a bundle the person's to write while `work` runs, as macOS keeps a mark from a file that isn't. */
async function writable(bundle: string, work: () => Promise<unknown>): Promise<void> {
  const were: [string, number][] = [];
  const inside = await readdir(bundle, { withFileTypes: true, recursive: true });
  try {
    for (const each of inside) {
      if (!each.isFile() && !each.isDirectory()) continue;
      const at = join(each.parentPath, each.name);
      const mode = (await lstat(at)).mode & 0o7777;
      if (mode & 0o200) continue;
      were.push([at, mode]);
      await chmod(at, mode | 0o200);
    }
    await work();
  } finally {
    for (const [at, mode] of were) await chmod(at, mode);
  }
}

/** A folder for the files codesign wants, gone afterwards. */
async function aside<T>(work: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), `klang-sign-${randomUUID().slice(0, 8)}-`));
  try {
    return await work(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

// A maker's signature over a package (klang-package/1 §1.3).

const FORMAT = 'klang-signature/1';
/** `signature.json` for a manifest, made with one of this Mac's Developer IDs. */
export const signManifest = (
  manifest: Uint8Array,
  { identity, team }: { readonly identity: string; readonly team: string },
): Promise<Uint8Array<ArrayBuffer>> =>
  aside(async (folder) => {
    const [file, detached] = [join(folder, 'manifest.json'), join(folder, 'signature')];
    await writeFile(file, manifest);
    await must('/usr/bin/codesign', [
      ...['--sign', identity, '--identifier', FORMAT, '--timestamp', '--detached', detached, file],
    ]);
    const text = JSON.stringify({
      ...{ format: FORMAT, team },
      detached: (await readFile(detached)).toString('base64'),
    });
    return new Uint8Array(new TextEncoder().encode(text));
  });
/** Which team signed a manifest; null: the signature doesn't fit it, or isn't one Apple vouches for. */
export async function manifestSigner(
  manifest: Uint8Array,
  signature: Uint8Array,
): Promise<string | null> {
  let said: { format?: unknown; team?: unknown; detached?: unknown } | null;
  try {
    said = JSON.parse(new TextDecoder().decode(signature));
  } catch {
    return null;
  }
  const { format, team, detached } = said ?? {};
  if (format !== FORMAT || typeof team !== 'string' || !TEAM.test(team)) return null;
  if (typeof detached !== 'string') return null;
  return aside(async (folder) => {
    const [file, beside] = [join(folder, 'manifest.json'), join(folder, 'signature')];
    await writeFile(file, manifest);
    await writeFile(beside, Buffer.from(detached, 'base64'));
    const { code } = await codesign([
      ...['--verify', '--detached', beside, `-R=${developerIdOf(team)}`, file],
    ]);
    return code === 0 ? team : null;
  });
}
