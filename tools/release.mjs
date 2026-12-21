// Makes the release: one archive, laid out as this repository is, with everything a Mac with Node needs to run the two
// commands: the built workspaces, what they depend on, and the test host. And the three libraries, each as a package of
// npm's. After `npm run build` and `make -C host`.
//
//   node tools/release.mjs [--tag v1.2.3] [--offline]
//
// `--tag`: refuses one that isn't the version of every part.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: { tag: { type: 'string' }, offline: { type: 'boolean' } },
});
const top = join(import.meta.dirname, '..');
const parts = ['packages', 'cli'].flatMap((kind) =>
  readdirSync(join(top, kind)).map((name) => `${kind}/${name}`),
);
const { version } = JSON.parse(readFileSync(join(top, 'package.json'), 'utf8'));
for (const part of parts) {
  const its = JSON.parse(readFileSync(join(top, part, 'package.json'), 'utf8'));
  for (const [what, says] of [
    [its.name, its.version],
    ...Object.entries(its.dependencies ?? {}).filter(([name]) => name.startsWith('@klang-feed/')),
  ])
    if (says !== version)
      throw new Error(`${part}: ${what} is ${says}, and the release ${version}`);
}
const { TOOL } = await import(join(top, 'cli/klang-feed/dist/validate/report.js'));
if (TOOL.version !== version) throw new Error(`klang-feed calls itself ${TOOL.version}`);
if (values.tag !== undefined && values.tag !== `v${version}`)
  throw new Error(`The tag is ${values.tag}, and the version ${version}`);

const work = mkdtempSync(join(tmpdir(), 'klang-feed-release-'));
try {
  const name = `klang-feed-${version}`;
  const into = join(work, name);
  mkdirSync(into);
  const take = (path) => {
    if (!existsSync(join(top, path))) throw new Error(`There is no ${path}: build it first`);
    cpSync(join(top, path), join(into, path), { recursive: true });
  };
  for (const path of [
    ...['README.md', 'package.json', 'package-lock.json', 'bin', 'docs', 'spec', 'conformance'],
    // The test host is built from these, and their licences go where it goes.
    ...['host/README.md', 'host/build/klang-test-host', 'host/vendor'],
    ...parts.flatMap((part) => [`${part}/package.json`, `${part}/dist`]),
  ])
    take(path);
  // Exactly what the lock names, by its digests, and no script of theirs is run.
  const how = ['--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'];
  execFileSync('npm', ['ci', ...how, ...(values.offline ? ['--offline'] : [])], {
    ...{ cwd: into, stdio: ['ignore', 'ignore', 'inherit'] },
  });
  for (const command of readdirSync(join(into, 'bin'))) {
    chmodSync(join(into, 'bin', command), 0o755);
    const says = execFileSync(join(into, 'bin', command), ['--help'], { encoding: 'utf8' });
    if (!says.startsWith(command) || says.split('\n').length < 5)
      throw new Error(`${command} doesn't run`);
  }
  const out = join(top, 'release');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out);
  const file = `${name}-macos.tar.gz`;
  execFileSync('/usr/bin/tar', ['-czf', join(out, file), '-C', work, name], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  // The libraries by themselves, for a program that installs plugins to be built with.
  const libraries = ['package', 'feed', 'verify'].flatMap((each) => [
    '--workspace',
    `packages/${each}`,
  ]);
  const pack = ['pack', ...libraries, '--ignore-scripts', '--silent', '--pack-destination', out];
  execFileSync('npm', pack, { cwd: top, stdio: ['ignore', 'ignore', 'inherit'] });
  const sums = readdirSync(out).map((each) => {
    const digest = createHash('sha256').update(readFileSync(join(out, each)));
    return `${digest.digest('hex')}  ${each}`;
  });
  writeFileSync(join(out, 'SHA256SUMS'), `${sums.join('\n')}\n`);
  console.log(`release/${file}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
