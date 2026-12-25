// Runs readers against the conformance vectors and prints PASS or FAIL per vector.
//   node conformance/run.mjs [feed|package|answers|bundle] [--readers library|reference] [--package-reader <module>]
// A reader is a module: feed readers export open({ trust, root, floor, built }) -> { step(...) }; package readers export
// read(bytes) -> { ok, digest, left } | { refused }; answers readers export answer({ manifest, mac, here }) ->
// { answers, looks }; bundle readers export digest(folder) -> hex.
import { deepStrictEqual } from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const VECTORS = join(import.meta.dirname, 'vectors');
const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--') && !args[args.indexOf(a) - 1]?.startsWith('--'));
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? resolve(args[i + 1]) : fallback;
};
/** What a step asks: everything it says but where, when and what to answer. */
const asked = ({ serve, at, expect, ...rest }) => rest;
/** `--readers library` (the packages, built) or `reference` (the readers written from the text alone). */
const ours = (kind) =>
  join(
    import.meta.dirname,
    'readers',
    args[args.indexOf('--readers') + 1] === 'library' && args.includes('--readers')
      ? 'library'
      : 'reference',
    `${kind}.mjs`,
  );
let failed = 0,
  passed = 0;
const report = (name, problem) => {
  if (problem) {
    failed++;
    console.log(`FAIL  ${name}  — ${problem}`);
  } else {
    passed++;
    console.log(`PASS  ${name}`);
  }
};

if (!only || only === 'feed') {
  const reader = await import(pathToFileURL(option('--feed-reader', ours('feed'))).href);
  for (const name of readdirSync(join(VECTORS, 'feed')).sort()) {
    const dir = join(VECTORS, 'feed', name);
    const vector = JSON.parse(readFileSync(join(dir, 'vector.json'), 'utf8'));
    const trust = mkdtempSync(join(tmpdir(), 'klang-feed-trust-'));
    const r = reader.open({
      trust,
      root: readFileSync(join(dir, 'root.json')),
      floor: vector.floor,
      ...(vector.built ? { built: Date.parse(vector.built) } : {}),
    });
    let problem = null;
    for (const [i, s] of vector.steps.entries()) {
      const got = await r.step({ ...asked(s), served: join(dir, s.serve), now: Date.parse(s.at) });
      try {
        deepStrictEqual(got, s.expect);
      } catch {
        problem = `step ${i + 1} (${s.action} on ${s.serve}): expected ${JSON.stringify(s.expect)}, got ${JSON.stringify(got)}`;
        break;
      }
    }
    rmSync(trust, { recursive: true, force: true });
    report(`feed/${name}: ${vector.says}`, problem);
  }
}

if ((!only || only === 'package') && existsSync(join(VECTORS, 'package'))) {
  const reader = await import(pathToFileURL(option('--package-reader', ours('package'))).href);
  const answers = JSON.parse(readFileSync(join(VECTORS, 'package', 'answers.json'), 'utf8'));
  for (const a of answers) {
    const got = await reader.read(readFileSync(join(VECTORS, 'package', a.file)));
    const want = a.refused
      ? { refused: a.refused }
      : { ok: true, digest: a.digest, left: a.left ?? [] };
    let problem = null;
    try {
      deepStrictEqual(got, want);
    } catch {
      problem = `expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`;
    }
    report(`package/${a.file}: ${a.says}`, problem);
  }
}

if (!only || only === 'answers') {
  const reader = await import(pathToFileURL(option('--answers-reader', ours('answers'))).href);
  for (const name of readdirSync(join(VECTORS, 'answers')).sort()) {
    const { says, expect, ...asks } = JSON.parse(
      readFileSync(join(VECTORS, 'answers', name), 'utf8'),
    );
    const got = await reader.answer(asks);
    let problem = null;
    try {
      deepStrictEqual(got, expect);
    } catch (error) {
      problem = error.message;
    }
    report(`answers/${name}: ${says}`, problem);
  }
}

if ((!only || only === 'bundle') && existsSync(join(VECTORS, 'bundle-digest'))) {
  const reader = await import(pathToFileURL(option('--bundle-reader', ours('bundle'))).href);
  const make = await import(pathToFileURL(join(import.meta.dirname, 'make', 'trees.mjs')).href);
  for (const name of readdirSync(join(VECTORS, 'bundle-digest')).sort()) {
    const vector = JSON.parse(readFileSync(join(VECTORS, 'bundle-digest', name), 'utf8'));
    const at = mkdtempSync(join(tmpdir(), 'klang-bundle-'));
    const folder = make.plant(at, vector.tree);
    const got = await reader.digest(folder);
    rmSync(at, { recursive: true, force: true });
    report(
      `bundle-digest/${name}: ${vector.says}`,
      got === vector.digest ? null : `expected ${vector.digest}, got ${got}`,
    );
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
