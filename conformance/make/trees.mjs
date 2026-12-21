// Plants a bundle tree from a vector's description: { "Contents/MacOS/x": { "file": "text", "x": true },
// "Contents/link": { "link": "MacOS/x" }, "Contents/Empty": { "folder": true } }. Git can't keep empty folders,
// modes or every name, so vectors describe trees and the harness makes them.
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function plant(at, tree, name = 'Example Gate.vst3') {
  const top = join(at, name);
  mkdirSync(top, { recursive: true });
  for (const [path, what] of Object.entries(tree)) {
    const to = join(top, path);
    mkdirSync(dirname(to), { recursive: true });
    if (what.folder) mkdirSync(to, { recursive: true });
    else if (what.link !== undefined) symlinkSync(what.link, to);
    else {
      writeFileSync(to, what.file);
      chmodSync(to, what.x ? 0o755 : 0o644);
    }
  }
  return top;
}
