import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Ask, type FeedSource, filesApart } from '@klang-feed/feed';
import { type FileStore, storedApart } from '@klang-feed/feed/write';
import { add } from '../src/add.ts';
import { look } from '../src/look.ts';
import { folderPlace } from '../src/publish.ts';
import { onlyLooked, releaseNamed, releaseStore, upload } from '../src/releases.ts';
import { DAY, Studio } from './studio.ts';

const digestOf = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const signal = new AbortController().signal;
const ASK: Ask = {
  ...{ id: 'acme/gate', revision: 1, installed: null },
  place: 'feed',
  processor: 'arm64',
  by: 'person',
};

/** GitHub's release, as far as its API is used: what it answers is what its documentation shows. */
function gitHub(o: { spoils?: boolean } = {}) {
  const assets = new Map<number, { name: string; bytes: Buffer; state: string }>();
  const asked: string[] = [];
  let last = 0;
  const shown = ([id, { name, bytes, state }]: [
    number,
    { name: string; bytes: Buffer; state: string },
  ]) => ({
    ...{ id, name, state, size: bytes.length },
    digest: state === 'uploaded' ? `sha256:${digestOf(bytes)}` : null,
  });
  const fake: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    asked.push(`${method} ${url.pathname}`);
    assert.strictEqual(new Headers(init?.headers).get('authorization'), 'Bearer secret');
    assert.strictEqual(init?.redirect, 'error');
    if (url.pathname.endsWith('/releases/tags/files')) return Response.json({ id: 7 });
    if (method === 'POST' && url.host === 'uploads.github.com') {
      const name = url.searchParams.get('name') ?? '';
      if ([...assets.values()].some((each) => each.name === name))
        return new Response(null, { status: 422 });
      const sent = Buffer.from(await new Response(init?.body).arrayBuffer());
      last += 1;
      assets.set(last, { name, bytes: o.spoils ? sent.subarray(1) : sent, state: 'uploaded' });
      return Response.json(shown([last, assets.get(last) as never]), { status: 201 });
    }
    if (method === 'DELETE') {
      assets.delete(Number(url.pathname.split('/').at(-1)));
      return new Response(null, { status: 204 });
    }
    if (url.pathname.endsWith('/releases/7/assets')) {
      const [page, most] = ['page', 'per_page'].map((name) => Number(url.searchParams.get(name)));
      const from = ((page ?? 1) - 1) * (most ?? 30);
      return Response.json([...assets].slice(from, from + (most ?? 30)).map(shown));
    }
    return new Response(null, { status: 404 });
  };
  return { assets, asked, fetch: fake };
}
const storeOf = (hub: ReturnType<typeof gitHub>, tag = 'files') =>
  releaseStore({ repository: 'acme/feed', tag, token: 'secret', fetch: hub.fetch });
const all = async (store: FileStore) =>
  (await Array.fromAsync(store.list())).map(({ path }) => path).sort();

test('a release holds a file once GitHub says it has those very bytes', async () => {
  const hub = gitHub();
  const store = storeOf(hub);
  const bytes = Buffer.from('a plugin');
  const [name, digest] = [`${digestOf(bytes)}.zip`, digestOf(bytes)];
  assert.strictEqual(await store.holds(name, digest), false);
  await store.put(name, new Blob([bytes]).stream(), digest);
  assert.strictEqual(await store.holds(name, digest), true);
  assert.deepStrictEqual(await all(store), [name]);
  await assert.rejects(store.put('x.zip', bytes, 'f'.repeat(64)), /not the file it names/);
  // Another run knows it by what GitHub says, and fetches nothing.
  const later = storeOf(hub);
  assert.strictEqual(await later.holds(name, digest), true);
  assert.ok(!hub.asked.some((each) => each.includes('/download/')));
});

test('what broke off, or is another file under its name, is sent anew', async () => {
  const hub = gitHub();
  const bytes = Buffer.from('a plugin');
  const [name, digest] = [`${digestOf(bytes)}.zip`, digestOf(bytes)];
  hub.assets.set(90, { name, bytes: Buffer.from('a pl'), state: 'starter' });
  const store = storeOf(hub);
  assert.strictEqual(await store.holds(name, digest), false);
  assert.deepStrictEqual(await all(store), []);
  await store.put(name, bytes, digest);
  assert.deepStrictEqual(
    [...hub.assets.values()].map((each) => String(each.bytes)),
    ['a plugin'],
  );
  await assert.rejects(storeOf(gitHub({ spoils: true })).put(name, bytes, digest), /another file/);
});

test('more files than a page are all seen, and a release nobody made is said', async () => {
  const hub = gitHub();
  for (let i = 0; i < 205; i++)
    hub.assets.set(1000 + i, { name: `${i}.zip`, bytes: Buffer.from(`${i}`), state: 'uploaded' });
  assert.strictEqual((await all(storeOf(hub))).length, 205);
  await assert.rejects(all(storeOf(hub, 'other')), /has no release other/);
  for (const wrong of ['acme/feed', 'acme/..@files', 'https://github.com/acme/feed@files', '@x'])
    assert.throws(() => releaseNamed(wrong), /is no release/);
});

test('a feed with its large files apart is read as one, and is published only with all of them', async () => {
  using studio = new Studio();
  await studio.begin();
  await studio.add('acme/gate', 1);
  await studio.approve();
  const files = folderPlace(join(studio.top, 'large'));
  const place = {
    store: storedApart(studio.place.store, files.store),
    source: filesApart(studio.place.source, files.source),
  };
  assert.strictEqual((await studio.publish(place)).offered, 1);
  const large = () => readdirSync(files.path);
  const [name = ''] = large();
  assert.match(name, /^([0-9a-f]{64})\.\1\.zip$/);
  assert.ok(
    !readdirSync(studio.out, { recursive: true }).some((each) => String(each).endsWith('.zip')),
  );
  const { feed } = await studio.mac(place.source);
  const into = join(studio.top, 'got');
  await feed.read(async (view) => {
    const [file] = (await view.allow(ASK, studio.top)).files;
    if (!file?.at) throw new Error('It has no place in the feed.');
    await view.fetch(file.at, into);
  }, signal);
  assert.strictEqual(digestOf(readFileSync(into)), name.slice(0, 64));
  // Gone from there, the next day's publishing brings it back; and with another file in its place too.
  for (const spoil of [
    () => rmSync(join(files.path, name)),
    () => writeFileSync(join(files.path, name), 'x'),
  ]) {
    spoil();
    studio.at += DAY;
    await studio.publish(place);
    assert.strictEqual(await files.store.holds(name, name.slice(0, 64)), true);
  }
});

test('its owner puts large files there, and publishing only looks whether they are', async () => {
  using studio = new Studio();
  await studio.begin();
  await studio.add('acme/gate', 1);
  await assert.rejects(upload(studio.folder, { to: storeOf(gitHub()), web: null }), /approved/);
  await studio.approve();
  const hub = gitHub();
  // Each run asks GitHub anew.
  const place = () => ({ store: storedApart(studio.place.store, onlyLooked(storeOf(hub))) });
  await assert.rejects(studio.publish(place()), /klang-feed upload/);
  const others = { name: 'somebody-else.zip', bytes: Buffer.from('x'), state: 'uploaded' };
  hub.assets.set(500, others);
  const put = await upload(studio.folder, { to: storeOf(hub), web: null });
  assert.strictEqual(put.length, 1);
  assert.deepStrictEqual(await upload(studio.folder, { to: storeOf(hub), web: null }), []);
  hub.asked.length = 0;
  // It reads them back from where they are served, which here is a folder.
  const files = folderPlace(join(studio.top, 'large'));
  await files.store.put(
    put[0] ?? '',
    hub.assets.get(1)?.bytes ?? Buffer.of(),
    put[0]?.slice(0, 64) ?? '',
  );
  const source = filesApart(studio.place.source, files.source);
  for (const repair of [false, true]) await studio.publish({ ...place(), source, repair });
  assert.deepStrictEqual(
    hub.asked.filter((each) => !each.startsWith('GET')),
    [],
  );
  assert.strictEqual(hub.assets.get(500), others);
});

test('a plugin is served by its licence only with its source beside it, and both go up', async () => {
  using studio = new Studio();
  await studio.begin();
  const source = studio.zip('int main() {}');
  const from = await studio.package('acme/gate', 1, 'gate', source);
  await assert.rejects(add(studio.folder, from), /serve it without its source/);
  await add(studio.folder, from, { files: [source] });
  await studio.approve();
  const put = await upload(studio.folder, { to: storeOf(gitHub()), web: null });
  assert.strictEqual(put.length, 2);
  assert.ok(put.some((name) => name.startsWith(digestOf(readFileSync(source)))));
});

test('who watches every hour asks for the end of a large file, and sees one that is gone or cut off', async () => {
  using studio = new Studio();
  await studio.begin();
  await studio.add('acme/gate', 1);
  await studio.approve();
  const files = folderPlace(join(studio.top, 'large'));
  await studio.publish({ store: storedApart(studio.place.store, files.store) });
  const [name = ''] = readdirSync(files.path);
  const bytes = readFileSync(join(files.path, name));
  let brought = 0;
  const counted: FeedSource = {
    ...files.source,
    stream(path, o) {
      brought += o.most - (o.from ?? 0);
      return files.source.stream(path, o);
    },
  };
  const problems = async (within?: number) => {
    brought = 0;
    const [root] = await studio.folder.roots();
    const { problems } = await look({
      ...{ root: root as Uint8Array, source: filesApart(studio.place.source, counted) },
      ...{ folder: studio.folder, now: studio.at, whole: true, within },
    });
    return problems.join();
  };
  assert.strictEqual(await problems(26), '');
  assert.strictEqual(brought, 1);
  assert.strictEqual(await problems(), '');
  assert.strictEqual(brought, bytes.length);
  writeFileSync(join(files.path, name), bytes.subarray(0, -1));
  assert.match(await problems(26), /acme\/gate 1, files\/.* is shorter than was signed/);
  rmSync(join(files.path, name));
  assert.match(await problems(26), /acme\/gate 1, files\/.*It has no files\//);
});
