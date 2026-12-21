// The reference bundle digest, version 1 (spec/receipt/klang-receipt-4.md §2). `lines` gives the text it hashes.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';

export function lines(folder) {
  const out = [];
  const walk = (rel) => {
    const names = readdirSync(join(folder, rel)).filter((n) => n !== '.DS_Store' && !(rel === 'Contents' && n === 'CodeResources'));
    // UTF-16 code units: JavaScript's default order.
    for (const n of names.sort()) {
      const r = rel ? `${rel}/${n}` : n;
      const st = lstatSync(join(folder, r));
      if (st.isSymbolicLink()) out.push(`L ${r} ${readlinkSync(join(folder, r))}`);
      else if (st.isDirectory()) { out.push(`D ${r}`); walk(r); }
      else out.push(`F ${r} ${st.mode & 0o111 ? 'x' : '-'} ${createHash('sha256').update(readFileSync(join(folder, r))).digest('hex')}`);
    }
  };
  walk('');
  return out.map((l) => `${l}\n`).join('');
}
export const digest = async (folder) => createHash('sha256').update(lines(folder), 'utf8').digest('hex');
