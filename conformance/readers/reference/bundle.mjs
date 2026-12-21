// The reference bundle digest, version 1 (spec/receipt/klang-receipt-4.md §2). `lines` gives the text it hashes.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';

const utf8 = (bytes, what) => {
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  if (text.includes('\n')) throw new Error(`${what} holds a line feed`);
  return text;
};
export function lines(folder) {
  const out = [];
  const walk = (at, rel) => {
    const byName = new Map();
    for (const entry of readdirSync(at, { encoding: 'buffer' })) {
      const name = utf8(entry, 'a name');
      if (name === '.DS_Store') continue;
      const composed = name.normalize('NFC');
      if (byName.has(composed)) throw new Error(`${composed} is there twice`);
      byName.set(composed, join(at, name));
    }
    // UTF-16 code units: JavaScript's default order.
    for (const name of [...byName.keys()].sort()) {
      const path = byName.get(name),
        r = rel ? `${rel}/${name}` : name;
      const st = lstatSync(path);
      if (st.isSymbolicLink())
        out.push(`L ${r} ${utf8(readlinkSync(path, { encoding: 'buffer' }), 'a link')}`);
      else if (st.isDirectory()) {
        out.push(`D ${r}`);
        walk(path, r);
      } else if (!st.isFile()) throw new Error(`${r} is no file, folder or link`);
      else if (r !== 'Contents/CodeResources')
        out.push(
          `F ${r} ${st.mode & 0o111 ? 'x' : '-'} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`,
        );
    }
  };
  walk(folder, '');
  return out.map((l) => `${l}\n`).join('');
}
export const digest = async (folder) =>
  createHash('sha256').update(lines(folder), 'utf8').digest('hex');
