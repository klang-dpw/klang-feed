/**
 * The one ZIP a package can be: entries stored as they are, sorted, without gaps, dates or extra fields. Any ZIP tool
 * opens it. Reading works out the entries, writes every byte around them again and compares, so there is nothing in a
 * file that the packer would not have put there: no second directory, no hidden bytes, no entry under two names.
 */
import { PackageProblem } from './problem.ts';

/** A file that is read a part at a time: a carried plugin can be larger than is wise to hold. */
export interface Source {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
}
/** What the package has no portable way to do over parts. `node:crypto` and `node:zlib` have both. */
export interface Sums {
  sha256(): { update(bytes: Uint8Array): void; hex(): string };
  crc32(bytes: Uint8Array, before: number): number;
}

export interface Entry {
  readonly name: string;
  readonly size: number;
  readonly crc: number;
}
export interface Placed extends Entry {
  /** Where its bytes begin. */
  readonly start: number;
}

const LOCAL = 30;
const CENTRAL = 46;
const END = 22;
/** The reader's, so it never changes: far more than a package is written with. */
const MAX_ENTRIES = 1024;
const MAX_NAME = 160;
/** Where a ZIP would need fields of another kind. */
const MAX_FILE = 2 ** 32 - 1;
/** 1 January 1980, the first day a ZIP can say. */
const DAY = 0x0021;
/** A plain file anyone may read, made on Unix. */
const MADE_BY = (3 << 8) | 10;
const MODE = (0o100644 << 16) >>> 0;

function words(size: number, put: (view: DataView) => void): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  put(new DataView(bytes.buffer));
  return bytes;
}
const ascii = (text: string) => new TextEncoder().encode(text);

/** The fields a local header and its line in the directory have in common, from `at`. */
function common(view: DataView, at: number, { name, size, crc }: Entry) {
  view.setUint16(at, 10, true);
  view.setUint16(at + 8, DAY, true);
  view.setUint32(at + 10, crc, true);
  view.setUint32(at + 14, size, true);
  view.setUint32(at + 18, size, true);
  view.setUint16(at + 22, name.length, true);
}
export function localHeader(entry: Entry): Uint8Array<ArrayBuffer> {
  const bytes = words(LOCAL + entry.name.length, (view) => {
    view.setUint32(0, 0x04034b50, true);
    common(view, 4, entry);
  });
  bytes.set(ascii(entry.name), LOCAL);
  return bytes;
}

/** Where each entry lies. */
function placed(entries: readonly Entry[]): Placed[] {
  let at = 0;
  return entries.map((entry) => {
    const start = at + LOCAL + entry.name.length;
    at = start + entry.size;
    return { ...entry, start };
  });
}

/** The directory that follows the last entry. */
export function directory(entries: readonly Entry[]): Uint8Array<ArrayBuffer> {
  const all = placed(entries);
  const last = all.at(-1);
  const offset = last ? last.start + last.size : 0;
  const size = all.reduce((sum, { name }) => sum + CENTRAL + name.length, 0);
  if (offset + size + END > MAX_FILE)
    throw new PackageProblem('too-large', 'A package is at most 4 GB.');
  const bytes = words(size + END, (view) => {
    let at = 0;
    for (const entry of all) {
      view.setUint32(at, 0x02014b50, true);
      view.setUint16(at + 4, MADE_BY, true);
      common(view, at + 6, entry);
      view.setUint32(at + 38, MODE, true);
      view.setUint32(at + 42, entry.start - LOCAL - entry.name.length, true);
      at += CENTRAL + entry.name.length;
    }
    view.setUint32(at, 0x06054b50, true);
    view.setUint16(at + 8, all.length, true);
    view.setUint16(at + 10, all.length, true);
    view.setUint32(at + 12, size, true);
    view.setUint32(at + 16, offset, true);
  });
  let at = 0;
  for (const { name } of all) {
    bytes.set(ascii(name), at + CENTRAL);
    at += CENTRAL + name.length;
  }
  return bytes;
}

const same = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);
const layout = () =>
  new PackageProblem(
    'layout',
    'This file is not laid out as a Klang package is. It may be damaged.',
  );

/** The bytes asked for, all of them: a file can be cut short while it is read. */
async function exactly(file: Source, offset: number, length: number) {
  const bytes = await file.read(offset, length);
  if (bytes.length !== length) throw layout();
  return bytes;
}

/** The entries of a file that is exactly what `localHeader` and `directory` would have written. */
export async function entriesOf(file: Source): Promise<Placed[]> {
  if (file.size < END) throw new PackageProblem('not-a-package', 'This is not a Klang package.');
  if (file.size > MAX_FILE) throw new PackageProblem('too-large', 'A package is at most 4 GB.');
  const start = await exactly(file, 0, 4);
  if (
    !same(
      start,
      words(4, (view) => view.setUint32(0, 0x04034b50, true)),
    )
  )
    throw new PackageProblem('not-a-package', 'This is not a Klang package.');
  const end = await exactly(file, file.size - END, END);
  const tail = new DataView(end.buffer, end.byteOffset, end.byteLength);
  const count = tail.getUint16(10, true);
  const size = tail.getUint32(12, true);
  if (tail.getUint32(0, true) !== 0x06054b50 || !count || count > MAX_ENTRIES) throw layout();
  if (size > MAX_ENTRIES * (CENTRAL + MAX_NAME) || size + END > file.size) throw layout();

  const written = await exactly(file, file.size - END - size, size + END);
  const view = new DataView(written.buffer, written.byteOffset, written.byteLength);
  const entries: Entry[] = [];
  for (let at = 0; entries.length < count; ) {
    if (at + CENTRAL > size) throw layout();
    const length = view.getUint16(at + 28, true);
    if (!length || length > MAX_NAME || at + CENTRAL + length > size) throw layout();
    const name = String.fromCharCode(...written.subarray(at + CENTRAL, at + CENTRAL + length));
    if (!/^[a-zA-Z0-9._/-]+$/.test(name)) throw layout();
    entries.push({ name, crc: view.getUint32(at + 16, true), size: view.getUint32(at + 24, true) });
    at += CENTRAL + length;
  }
  const all = placed(entries);
  const last = all.at(-1);
  if (!last || last.start + last.size + size + END !== file.size) throw layout();
  if (!same(written, directory(entries))) throw layout();
  for (const entry of all) {
    const header = localHeader(entry);
    if (!same(await exactly(file, entry.start - header.length, header.length), header))
      throw layout();
  }
  return all;
}
