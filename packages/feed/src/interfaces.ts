/**
 * The seams of klang-feed/1, as TypeScript declarations (README.md says what each promises). Implementations in other
 * languages keep the same operations and promises. Nothing here names a host, a product or a place on disk.
 */

/** A feed's identity: the SHA-256 of its 1.root.json, in hex. */
export type FeedId = string;

/** Where a feed's files are read from. Every source is equally untrusted: the signatures decide. */
export interface FeedSource {
  /**
   * A small file, whole, by its path below the feed's address (`metadata/timestamp.json`, `targets/catalog/<d>.1.json`).
   * `etag`: what the reader has; answers `unchanged` when that is current. `most`: refuse past this many bytes, before
   * holding them. `missing` only for a file that isn't there; any other failure throws.
   */
  get(
    path: string,
    o: { etag?: string; most: number; signal: AbortSignal },
  ): Promise<{ bytes: Uint8Array; etag: string | null } | 'unchanged' | 'missing'>;
  /**
   * A large file as a stream, from byte `from` on, so a download resumes and is never held whole. `most`: the length its
   * signer states; the stream fails past it.
   */
  stream(
    path: string,
    o: { from?: number; most: number; signal: AbortSignal },
  ): Promise<ReadableStream<Uint8Array> | 'missing'>;
}

/** Where a feed's files are written, by whoever publishes it. */
export interface FeedStore {
  /** One publishing at a time holds the store; the returned function lets go. */
  hold(signal: AbortSignal): Promise<() => Promise<void>>;
  /** Whether that very file lies there, by its bytes and not by its name alone. */
  holds(path: string, sha256: string): Promise<boolean>;
  /** A target under its digest (`targets/<folder>/<digest>.<name>`), in place of whatever lay there. */
  put(path: string, bytes: Uint8Array | ReadableStream<Uint8Array>, sha256: string): Promise<void>;
  /**
   * The new metadata files, made visible together and after every target they name: never a mix of two feeds. A plain
   * folder can't do that for a new root, which readers ask for by its number: it puts that last but for the timestamp.
   */
  commit(metadata: ReadonlyMap<string, Uint8Array>): Promise<void>;
  /** Takes one away: what nobody of the feed's put there, or no kept metadata names. */
  remove(path: string): Promise<void>;
  /** What is stored, with its length: to find what is missing, or shouldn't be there. */
  list(): AsyncIterable<{ path: string; bytes: number }>;
}

/** A role's file as it was accepted: its name (`timestamp`, `bin-3a`) and exact bytes. */
export interface TrustedFile {
  readonly role: string;
  readonly bytes: Uint8Array;
}

/** What is trusted of one feed. */
export interface Trusted {
  /** The accepted files, by role. */
  readonly files: ReadonlyMap<string, TrustedFile>;
  /** What the statuses accepted since this approval (its `targets` version) took away (klang-feed/1 §5.6). */
  readonly remembered: {
    readonly approval: number;
    readonly withdrawn: readonly string[];
    readonly unfit: readonly { readonly id: string; readonly revision: number }[];
  };
}

/**
 * What a reader keeps per feed: the root it trusts and the newest metadata it accepted, so nothing older is believed
 * again. One refresh at a time holds a feed's store.
 */
export interface TrustStore {
  /** What is kept of a feed, or null for a feed never read. */
  load(feed: FeedId): Promise<Trusted | null>;
  /** Replaces what is kept of a feed, all at once. */
  save(feed: FeedId, trusted: Trusted): Promise<void>;
  /** Holds the feed's store for one refresh; the returned function lets go. */
  hold(feed: FeedId, signal: AbortSignal): Promise<() => Promise<void>>;
}

/** One finding of a check, as klang-report/1 writes it. */
export interface Finding {
  readonly check: string;
  readonly about: string | null;
  readonly outcome: 'passes' | 'notes' | 'warns' | 'stops' | 'not-run';
  readonly expected: string | null;
  readonly found: string | null;
}

/** What a check may use: the package, its files, the last report's findings, and a way to look outside. */
export interface CheckContext {
  readonly manifest: unknown;
  readonly digest: string;
  /** The package file. */
  readonly package: Uint8Array;
  /** A file the manifest names, by digest, checked and on disk; null where it couldn't be had. */
  readonly file: (sha256: string) => Promise<string | null>;
  readonly before: readonly Finding[];
  readonly fetch: (
    url: string,
    o: { method: 'HEAD' | 'GET'; signal: AbortSignal },
  ) => Promise<Response>;
  readonly signal: AbortSignal;
}

/** A validation check: reads what a package states, and answers findings. It runs nothing from the package. */
export interface Check {
  /** `<family>.<name>`. */
  readonly name: string;
  /** 1 form, 2 links, 3 files, 4 contents, 5 it works, 6 rights. */
  readonly level: 1 | 2 | 3 | 4 | 5 | 6;
  run(context: CheckContext): Promise<readonly Finding[]>;
}
