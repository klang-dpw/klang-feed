/**
 * The one file that knows the TUF client. tuf-js does what TUF asks of a client: signatures, versions, expiry, the
 * order of an update. Here are its files kept in a folder of their own for one session, the rules that klang-feed/1 §5
 * puts on bytes as they arrive, and the roles tuf-js holds in memory, on which the rest of the rules run.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Metadata, MetadataKind, Targets } from '@tufjs/models';
import { type Fetcher, Updater } from 'tuf-js';
import { DownloadHTTPError, PersistError } from 'tuf-js/dist/error.js';
import type { TrustedMetadataStore } from 'tuf-js/dist/store.js';
import { type BinIndex, PLAIN } from './documents.ts';
import {
  bodyDigest,
  CEILING,
  checkLeaf,
  checkPlugins,
  checkRoot,
  mostOfRole,
  type Signed,
  signedOf,
} from './form.ts';
import type { FeedSource } from './interfaces.ts';
import { FeedProblem } from './problem.ts';

/**
 * tuf-js as it is used here. Two of these it keeps to itself, and the rules need them: the roles it verified, and
 * following the roots alone. Its version is pinned exactly, and the conformance vectors run against it.
 */
interface Client extends Pick<Updater, 'refresh' | 'getTargetInfo'> {
  readonly trustedSet: Omit<TrustedMetadataStore, 'referenceTime'> & { referenceTime: Date };
  loadRoot(): Promise<void>;
}
type Online = 'timestamp' | 'snapshot' | 'status';
const KIND = {
  timestamp: MetadataKind.Timestamp,
  snapshot: MetadataKind.Snapshot,
  status: MetadataKind.Targets,
} as const;

/** What a role signs of a target. */
export interface TargetInfo {
  readonly path: string;
  readonly length: number;
  readonly sha256: string;
  readonly custom: Readonly<Record<string, unknown>>;
}

/** What tuf-js found wrong, in the words of §6. It wraps its errors in text, so the text is what there is. */
function asProblem(error: unknown): unknown {
  if (error instanceof FeedProblem) return error;
  // This Mac's disk is at fault, and not the feed.
  if (error instanceof PersistError)
    return new Error(`What was read can’t be kept: ${error.message}`);
  const text = error instanceof Error ? `${error.constructor.name}: ${error.message}` : `${error}`;
  // It trips over a role the snapshot doesn't name with a bare TypeError, and wraps every other fault it finds.
  if (error instanceof TypeError)
    return new FeedProblem('missing', 'Its snapshot doesn’t name a role.', { cause: error });
  const kinds = [
    ['signature', /signed by|unsigned/i, 'A part of it isn’t signed by its keys.'],
    ['expired', /expired/i, 'A part of it has expired.'],
    [
      'version',
      /BadVersion|Missing file|less than|does not match snapshot version|Expected version/i,
      'A part of it is older than what was read before.',
    ],
    ['digest', /LengthOrHash|LengthMismatch|hash|length/i, 'A part of it was changed on its way.'],
  ] as const;
  const [kind, , says] = kinds.find(([, words]) => words.test(text)) ?? [
    'malformed',
    null,
    'A part of it is not as TUF says.',
  ];
  return new FeedProblem(kind, says, { cause: error });
}

const BASE = 'https://feed.invalid/metadata';

/** The FeedSource as tuf-js fetches, with the rules on bytes before they are stored. */
class Checked implements Fetcher {
  readonly #source: FeedSource;
  readonly #now: number;
  readonly #signal: AbortSignal;
  /** The bin index, once the approval in use is known. */
  index: BinIndex | null = null;
  /** Whether a root holds by the one trusted now. */
  holds: (root: Uint8Array) => boolean = () => false;
  /** The root that wasn't there: the client looks twice in one refresh, and once is enough. */
  #noRoot: string | null = null;
  /** What this threw, which tuf-js would hand on as text: a failure of the network too. */
  fault: unknown = null;

  constructor(source: FeedSource, now: number, signal: AbortSignal) {
    this.#source = source;
    this.#now = now;
    this.#signal = signal;
  }

  async downloadBytes(url: string, stated: number): Promise<Buffer> {
    const name = decodeURIComponent(url.slice(BASE.length + 1));
    const role = name.replace(/^\d+\./, '').replace(/\.json$/, '');
    const ended = () => new DownloadHTTPError('no further root', 404);
    if (name === this.#noRoot) throw ended();
    try {
      const got = await this.#source.get(`metadata/${name}`, {
        most: mostOfRole(role),
        signal: this.#signal,
      });
      if (got === 'missing' || got === 'unchanged') {
        // The end of the roots is no fault.
        if (role === 'root') {
          this.#noRoot = name;
          throw ended();
        }
        throw new FeedProblem(
          'missing',
          name === 'timestamp.json'
            ? 'There is no feed there: it has no metadata/timestamp.json.'
            : `It has no ${name}.`,
        );
      }
      if (got.bytes.length > stated)
        throw new FeedProblem('digest', `${name} is longer than its signer says.`);
      this.#check(role, name, got.bytes);
      return Buffer.from(got.bytes);
    } catch (error) {
      if (!(error instanceof DownloadHTTPError)) this.fault ??= error;
      throw error;
    }
  }

  #check(role: string, name: string, bytes: Uint8Array): void {
    const signed = signedOf(bytes, name);
    if ((role === 'timestamp' || role === 'snapshot') && !hasMeta(signed))
      throw new FeedProblem('malformed', `Its ${role} names no files by their versions.`);
    if (role in KIND && beyondCeiling(signed, this.#now))
      throw new FeedProblem('ceiling', `Its ${role} lasts longer than 8 days.`);
    // What a root says of itself counts only once its signatures hold. tuf-js refuses the others.
    if (role === 'root' && this.holds(bytes)) checkRoot(signed);
    if (role === 'status') checkLeaf(signed, role);
    if (!this.index || !(role === 'plugins' || role.startsWith('bin-'))) return;
    const want = role === 'plugins' ? this.index.plugins : this.index.bins[role];
    if (bodyDigest(signed) !== want?.signed)
      throw new FeedProblem('bins', `Its ${role} is not the one its approval signed.`);
    if (role === 'plugins') checkPlugins(signed);
    else checkLeaf(signed, role);
  }

  downloadFile<T>(): Promise<T> {
    throw new Error('Targets are fetched through the FeedSource.');
  }
}

const hasMeta = ({ meta }: Signed): boolean =>
  typeof meta === 'object' &&
  meta !== null &&
  Object.values(meta).every((each) =>
    Number.isSafeInteger((each as { version?: unknown })?.version),
  );
const beyondCeiling = (signed: Signed, now: number) => Date.parse(signed.expires) - now > CEILING;

/** One session with a feed's metadata: from what was trusted before, through a refresh, to what is trusted after. */
export class Session {
  readonly #folder: string;
  readonly #updater: Client;
  readonly #fetcher: Checked;
  readonly #now: number;
  /** The bins used so far, each compared with the index once: a feed looks up hundreds of paths in one. */
  readonly #compared = new Set<string>();
  #turn: Promise<unknown> = Promise.resolve();

  private constructor(folder: string, fetcher: Checked, now: number) {
    this.#folder = folder;
    this.#fetcher = fetcher;
    this.#now = now;
    this.#updater = new Updater({
      ...{ metadataDir: folder, metadataBaseUrl: BASE, fetcher },
      config: {
        maxRootRotations: 256,
        rootMaxLength: mostOfRole('root'),
        timestampMaxLength: mostOfRole('timestamp'),
        snapshotMaxLength: mostOfRole('snapshot'),
        targetsMaxLength: mostOfRole('bin'),
      },
    }) as unknown as Client;
    // All of a session is judged at one moment, as TUF says.
    this.#updater.trustedSet.referenceTime = new Date(now);
    const { trustedSet } = this.#updater;
    fetcher.holds = (root) => signs(trustedSet.root, 'root', MetadataKind.Root, root);
  }

  /** `files`: what was trusted before, by role, its root at least. */
  static async open(
    files: ReadonlyMap<string, Uint8Array>,
    o: { source: FeedSource; now: number; signal: AbortSignal },
  ): Promise<Session> {
    const root = files.get('root');
    if (!root) throw new Error('A feed is read from a root.');
    checkRoot(signedOf(root, 'root'));
    const folder = await mkdtemp(join(tmpdir(), 'klang-feed-'));
    try {
      for (const [role, bytes] of files) await writeFile(join(folder, `${role}.json`), bytes);
      return new Session(folder, new Checked(o.source, o.now, o.signal), o.now);
    } catch (error) {
      await rm(folder, { recursive: true, force: true });
      throw error;
    }
  }

  /** What is trusted now, by role: also after a refresh that failed, as far as it held. */
  async files(): Promise<Map<string, Uint8Array>> {
    const names = (await readdir(this.#folder)).filter((name) => name.endsWith('.json'));
    return new Map(
      await Promise.all(
        names.map(
          async (name) =>
            [
              decodeURIComponent(name.slice(0, -'.json'.length)),
              new Uint8Array(await readFile(join(this.#folder, name))),
            ] as const,
        ),
      ),
    );
  }
  close = (): Promise<void> => rm(this.#folder, { recursive: true, force: true });

  /** One at a time: tuf-js holds one state, and so does the fault its fetcher found. */
  #run<T>(work: () => Promise<T>): Promise<T> {
    const done = this.#turn.then(async () => {
      this.#fetcher.fault = null;
      try {
        return await work();
      } catch (error) {
        throw this.#fetcher.fault ?? asProblem(error);
      }
    });
    this.#turn = done.catch(() => undefined);
    return done;
  }

  /** Roots, timestamp, snapshot and the approval, whose signed body this answers with. */
  async refresh(): Promise<Signed> {
    // New roots first: a new online key also ends what a thief had stored (§5.1).
    await this.#run(() => this.#updater.loadRoot());
    for (const role of ['timestamp', 'snapshot'] as const) await this.#notBeyond(role);
    await this.#run(() => this.#updater.refresh());
    return this.#signed('targets');
  }

  /** What the feed calls itself, for a person: null where that is no plain text of 1 to 80 characters. */
  get name(): string | null {
    const says = this.#signed('root')['x-klang'] as { name?: unknown } | undefined;
    const name = says?.name;
    return typeof name === 'string' && name.length <= 80 && PLAIN.test(name) ? name : null;
  }

  /** The bins looked up from here on are the ones this index names (§5.4). */
  bindTo(index: BinIndex): void {
    this.#fetcher.index = index;
  }

  /** A role this session holds, by its signed body: verified, and never read back from a file. */
  #signed(role: string): Signed {
    const held = this.#updater.trustedSet.getRole(role);
    if (!held) throw new FeedProblem('missing', `It has no ${role}.`);
    return held.signed.toJSON() as unknown as Signed;
  }

  /** §5.1: a stored file beyond the ceiling that the keys trusted now still sign says that the clock is wrong. */
  async #notBeyond(role: Online): Promise<void> {
    const bytes = await readFile(join(this.#folder, `${role}.json`)).catch(() => null);
    if (!bytes || !beyondCeiling(signedOf(bytes, role), this.#now)) return;
    const { root, targets } = this.#updater.trustedSet;
    if (signs(role === 'status' ? targets : root, role, KIND[role], bytes))
      throw new FeedProblem(
        'clock',
        'What was read of this feed before is from a later day. Check the clock.',
      );
  }

  /** What the approval's status role signs of `path`; null where it signs no such file. */
  async status(path: string): Promise<TargetInfo | null> {
    await this.#notBeyond('status');
    const info = await this.#find(path);
    const status = this.#signed('status');
    checkLeaf(status, 'status');
    this.stillGood('status', this.#now);
    return info;
  }
  /** Throws where anything this session used has expired at `now`: an act may come long after its refresh. */
  allStillGood(now: number): void {
    const bins = [...this.#compared];
    for (const role of ['root', 'timestamp', 'snapshot', 'targets', 'status', 'plugins', ...bins])
      if (this.#updater.trustedSet.getRole(role)) this.stillGood(role, now);
  }
  stillGood(role: string, now: number): void {
    if (Date.parse(this.#signed(role).expires) <= now)
      throw new FeedProblem('expired', `Its ${role} has expired.`);
  }

  /** What the approval itself signs of `path`. */
  top = (path: string): Promise<TargetInfo | null> => this.#find(path);

  /** What a bin signs of `path`, by the bin rule (§5.4): on the roles held, whether fetched now or before. */
  async plugin(path: string, index: BinIndex): Promise<TargetInfo | null> {
    const info = await this.#find(path);
    const signed = this.#updater.trustedSet.getRole('plugins')?.signed;
    const bin = signed instanceof Targets ? binOf(signed, path) : '';
    if (this.#compared.has(bin)) return info;
    const plugins = this.#signed('plugins');
    checkPlugins(plugins);
    const held = this.#signed(bin);
    const is = (role: Signed, want: { version: number; signed: string } | undefined) =>
      role.version === want?.version && bodyDigest(role) === want?.signed;
    if (!is(plugins, index.plugins) || !is(held, index.bins[bin]))
      throw new FeedProblem('bins', `Its ${bin} is not the one its approval signed.`);
    checkLeaf(held, bin);
    this.#compared.add(bin);
    return info;
  }

  async #find(path: string): Promise<TargetInfo | null> {
    const info = await this.#run(() => this.#updater.getTargetInfo(path));
    if (!info) return null;
    const { sha256, ...others } = info.hashes;
    if (!sha256 || !/^[0-9a-f]{64}$/.test(sha256) || Object.keys(others).length)
      throw new FeedProblem('malformed', `It gives ${path} another digest than one SHA-256.`);
    return { path, length: info.length, sha256, custom: info.custom };
  }
}

/** Whether `by` delegates `role` to the keys that signed these bytes. */
function signs(
  by: { verifyDelegate(role: string, metadata: ReturnType<typeof metadataOf>): void } | undefined,
  role: string,
  kind: MetadataKind,
  bytes: Uint8Array,
): boolean {
  try {
    by?.verifyDelegate(role, metadataOf(kind, bytes));
    return by !== undefined;
  } catch {
    return false;
  }
}
const metadataOf = (kind: MetadataKind, bytes: Uint8Array) =>
  Metadata.fromJSON(kind as MetadataKind.Targets, JSON.parse(new TextDecoder().decode(bytes)));
const binOf = (plugins: Targets, path: string): string =>
  plugins.delegations?.succinctRoles?.getRoleForTarget(path) ?? '';
/** Which bin each path of a feed's plugins falls in, by its `plugins` role: as every reader's client says. */
export function binsOf(plugins: unknown): {
  readonly names: readonly string[];
  readonly of: (path: string) => string;
} {
  const { signed } = Metadata.fromJSON(MetadataKind.Targets, {
    ...{ signed: JSON.parse(JSON.stringify(plugins)), signatures: [] },
  } as never);
  const succinct = signed instanceof Targets ? signed.delegations?.succinctRoles : undefined;
  if (!succinct) throw new Error('No bins.');
  return { names: [...succinct.getRoles()], of: (path) => succinct.getRoleForTarget(path) };
}
