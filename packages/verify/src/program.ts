/**
 * What a Mac's program file says of itself in its first bytes (Mach-O): the processors it is for, and the oldest macOS
 * it runs on. Read here, as Apple's own readers (`lipo`, `vtool`) come with its developer tools, which few Macs have.
 */
import { type FileHandle, open } from 'node:fs/promises';
import type { Architecture } from '@klang-feed/package';

export interface Slice {
  readonly architecture: Architecture;
  /** As `11.0`; null where it doesn't say. */
  readonly minimumMacos: string | null;
}
const X86_64 = 0x01000007;
const ARM64 = 0x0100000c;
/** What a DAW of today loads: any x86_64 but the kind for newer Intel chips alone, and arm64 or Apple's own arm64e. */
const kindOf = (cpu: number, sub: number): Architecture | null => {
  if (cpu === ARM64) return 'arm64';
  return cpu === X86_64 && (sub & 0xffffff) !== 8 ? 'x86_64' : null;
};
const MOST_KINDS = 32;
const MOST_COMMANDS = 1 << 20;
const LC_VERSION_MIN_MACOSX = 0x24;
const LC_BUILD_VERSION = 0x32;
const MACOS = 1;

/** Each processor once. Empty: it is no program for a Mac of today. */
export async function slicesOf(path: string): Promise<Slice[]> {
  const file = await open(path, 'r');
  try {
    const head = await bytesOf(file, 0, 8);
    if (!head) return [];
    const magic = head.readUInt32BE(0);
    const found: Slice[] = [];
    const take = async (offset: number) => {
      if (!Number.isSafeInteger(offset)) return;
      const slice = await sliceAt(file, offset);
      if (slice && !found.some(({ architecture }) => architecture === slice.architecture))
        found.push(slice);
    };
    if (magic === 0xcafebabe || magic === 0xcafebabf) {
      const wide = magic === 0xcafebabf;
      const count = head.readUInt32BE(4);
      // A Java class begins with the same word, and then a version larger than this.
      if (count > MOST_KINDS) return [];
      const size = wide ? 32 : 20;
      const table = await bytesOf(file, 8, count * size);
      for (let at = 0; table && at < table.length; at += size)
        await take(wide ? Number(table.readBigUInt64BE(at + 8)) : table.readUInt32BE(at + 8));
    } else await take(0);
    return found.sort((a, b) => (a.architecture < b.architecture ? -1 : 1));
  } finally {
    await file.close();
  }
}

async function sliceAt(file: FileHandle, offset: number): Promise<Slice | null> {
  const head = await bytesOf(file, offset, 32);
  // Every 64-bit program for a Mac of today is written in this order.
  if (head?.readUInt32LE(0) !== 0xfeedfacf) return null;
  const architecture = kindOf(head.readUInt32LE(4), head.readUInt32LE(8));
  if (!architecture) return null;
  const size = head.readUInt32LE(20);
  const commands = size <= MOST_COMMANDS ? await bytesOf(file, offset + 32, size) : null;
  let minimumMacos: string | null = null;
  for (let at = 0; commands && at + 16 <= commands.length; ) {
    const kind = commands.readUInt32LE(at);
    const length = commands.readUInt32LE(at + 4);
    if (kind === LC_VERSION_MIN_MACOSX) minimumMacos = versionOf(commands.readUInt32LE(at + 8));
    if (kind === LC_BUILD_VERSION && commands.readUInt32LE(at + 8) === MACOS)
      minimumMacos = versionOf(commands.readUInt32LE(at + 12));
    if (length < 8) break;
    at += length;
  }
  return { architecture, minimumMacos };
}
const versionOf = (packed: number) => {
  const [major, minor, patch] = [packed >>> 16, (packed >>> 8) & 255, packed & 255];
  return patch ? `${major}.${minor}.${patch}` : `${major}.${minor}`;
};
async function bytesOf(file: FileHandle, at: number, length: number): Promise<Buffer | null> {
  const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, at);
  return bytesRead === length ? buffer : null;
}
