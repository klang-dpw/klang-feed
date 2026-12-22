// Gives every part of this repository its next version, the same for all, as tools/release.mjs asks:
//
//   node tools/version.mjs 1.2.3
//
// A release that was handed to anybody is never made again under its version: whoever has it wouldn't hear of the change,
// as npm looks at the version alone.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const top = join(import.meta.dirname, '..');
const next = process.argv[2] ?? '';
const numbers = (version) => /^(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
const { version } = JSON.parse(readFileSync(join(top, 'package.json'), 'utf8'));
const [now, then] = [numbers(version), numbers(next)];
if (!now || !then) throw new Error('Which version? Three numbers: 1.2.3');
const at = now.findIndex((each, index) => each !== then[index]);
if (at < 0 || then[at] < now[at]) throw new Error(`${next} doesn't come after ${version}`);

const edit = (path, change) => {
  const file = join(top, path);
  writeFileSync(file, change(readFileSync(file, 'utf8')));
};
const parts = ['packages', 'cli'].flatMap((kind) =>
  readdirSync(join(top, kind)).map((name) => `${kind}/${name}`),
);
const ours = (text) =>
  text
    .replace(`"version": "${version}"`, `"version": "${next}"`)
    .replaceAll(new RegExp(`("@klang-feed/[a-z]+": )"${version}"`, 'g'), `$1"${next}"`);
for (const part of ['.', ...parts]) edit(`${part}/package.json`, ours);
edit('package-lock.json', (text) => {
  const lock = JSON.parse(text);
  lock.version = next;
  for (const part of ['', ...parts]) {
    const its = lock.packages[part];
    its.version = next;
    for (const name of Object.keys(its.dependencies ?? {}))
      if (name.startsWith('@klang-feed/')) its.dependencies[name] = next;
  }
  return `${JSON.stringify(lock, null, 2)}\n`;
});
edit('cli/klang-feed/src/validate/report.ts', (text) =>
  text.replace(
    `name: 'klang-feed', version: '${version}'`,
    `name: 'klang-feed', version: '${next}'`,
  ),
);
console.log(`${version} → ${next}`);
