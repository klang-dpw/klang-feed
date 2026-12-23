import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { type Ask, type FeedSource, filesApart } from '@klang-feed/feed';
import { add } from '../src/add.ts';
import { look } from '../src/look.ts';
import { folderPlace } from '../src/publish.ts';
import { recover } from '../src/recover.ts';
import { releaseNamed, releaseStore, upload } from '../src/releases.ts';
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

test('a release holds a file once GitHub says it has those very bytes', async () => {
  const hub = gitHub();
  const store = storeOf(hub);
  const bytes = Buffer.from('a plugin');
  const [name, digest] = [`${digestOf(bytes)}.zip`, digestOf(bytes)];
  assert.strictEqual(await store.holds(name, digest), false);
  await store.put(name, new Blob([bytes]).stream(), digest);
  assert.strictEqual(await store.holds(name, digest), true);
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
  const last = digestOf(Buffer.from('204'));
  assert.strictEqual(await storeOf(hub).holds('204.zip', last), true);
  await assert.rejects(storeOf(hub, 'other').holds('204.zip', last), /has no release other/);
  for (const wrong of ['acme/feed', 'acme/..@files', 'https://github.com/acme/feed@files', '@x'])
    assert.throws(() => releaseNamed(wrong), /is no release/);
});

/** A feed of one plugin, whose file lies in a release. Macs read that here from a folder, `large`. */
async function apart(hub = gitHub()) {
  const studio = new Studio();
  await studio.begin();
  await studio.add('acme/gate', 1);
  await studio.approve();
  const large = folderPlace(join(studio.top, 'large'));
  const [name = ''] = await upload(studio.folder, { to: storeOf(hub), web: null });
  const [asset] = [...hub.assets.values()];
  if (!asset) throw new Error('nothing was put there');
  await large.store.put(name, asset.bytes, name.slice(0, 64));
  // Each run asks GitHub anew.
  const publish = (more = {}) => studio.publish({ apart: storeOf(hub), ...more });
  const nextDay = () => {
    studio.at += DAY;
    return publish();
  };
  return { studio, hub, large, name, asset, publish, nextDay };
}

test('a feed with its large files apart is read as one, and has none of them itself', async () => {
  const { studio, large, name, publish } = await apart();
  using _ = studio;
  assert.match(name, /^([0-9a-f]{64})\.\1\.zip$/);
  const out = await publish();
  assert.deepStrictEqual([out.offered, out.amiss], [1, []]);
  assert.ok(
    !readdirSync(studio.out, { recursive: true }).some((each) => String(each).endsWith('.zip')),
  );
  const { feed } = await studio.mac(filesApart(studio.place.source, large.source));
  const into = join(studio.top, 'got');
  await feed.read(async (view) => {
    const [file] = (await view.allow(ASK, studio.top)).files;
    if (!file?.at) throw new Error('It has no place in the feed.');
    await view.fetch(file.at, into);
  }, signal);
  assert.strictEqual(digestOf(readFileSync(into)), name.slice(0, 64));
});

test('an approval goes out only with all its large files, which its owner puts there', async () => {
  using studio = new Studio();
  await studio.begin();
  await studio.add('acme/gate', 1);
  await assert.rejects(upload(studio.folder, { to: storeOf(gitHub()), web: null }), /approved/);
  await studio.approve();
  const hub = gitHub();
  await assert.rejects(studio.publish({ apart: storeOf(hub) }), /klang-feed upload/);
  // One that lies with the feed says nothing of where Macs look for it.
  await studio.publish();
  await studio.add('acme/gate', 2);
  await studio.approve();
  await assert.rejects(studio.publish({ apart: storeOf(hub) }), /klang-feed upload/);
  assert.strictEqual((await upload(studio.folder, { to: storeOf(hub), web: null })).length, 2);
  assert.deepStrictEqual(await upload(studio.folder, { to: storeOf(hub), web: null }), []);
  hub.asked.length = 0;
  for (const repair of [false, true]) await studio.publish({ apart: storeOf(hub), repair });
  assert.deepStrictEqual(
    hub.asked.filter((each) => !each.startsWith('GET')),
    [],
  );
});

test('what is out is renewed, and a pause goes out, whatever became of a large file, which is said', async () => {
  const { studio, hub, name, asset, publish, nextDay } = await apart();
  using _ = studio;
  await publish();
  const bytes = asset.bytes;
  // Another file of the same length, one that is gone, and nobody to ask.
  asset.bytes = Buffer.alloc(bytes.length);
  assert.match((await nextDay()).amiss.join(), new RegExp(`${name} .* is another file`));
  hub.assets.clear();
  await studio.folder.decide((was) => ({
    ...was,
    paused: [
      {
        ...{ id: 'acme/gate', revision: 1, way: 'feed' as const, reason: 'It crashes' },
        since: new Date(studio.at).toISOString().replace(/\.\d+/, ''),
      },
    ],
  }));
  const gone = await nextDay();
  assert.match(gone.amiss.join(), /klang-feed upload/);
  assert.strictEqual(gone.taken.paused.length, 1);
  const away: typeof fetch = async () => new Response(null, { status: 403 });
  const release = { repository: 'acme/feed', tag: 'files', token: null, fetch: away };
  studio.at += DAY;
  const { amiss } = await publish({ apart: releaseStore(release) });
  assert.match(amiss.join(), /Nobody can tell now .*403/);
});

test('what was withdrawn is missed by nobody once it is taken away, and is never put back', async () => {
  const { studio, hub, name, publish, nextDay } = await apart();
  using _ = studio;
  await publish();
  await studio.folder.decide((was) => ({
    ...was,
    withdrawn: [
      {
        ...{ id: 'acme/gate', revision: 1, sha256: name.slice(0, 64), say: 'It does harm' },
        at: new Date(studio.at).toISOString().replace(/\.\d+/, ''),
      },
    ],
  }));
  hub.assets.clear();
  assert.deepStrictEqual((await nextDay()).amiss, []);
  await assert.rejects(upload(studio.folder, { to: storeOf(hub), web: null }), /Approve again/);
});

test('a lost folder is brought back with the large files from where they lie', async () => {
  const { studio, large, publish } = await apart();
  using _ = studio;
  await publish();
  const again = new Studio();
  using __ = again;
  const [root] = await studio.folder.roots();
  await again.folder.begin({ bits: 3, repository: null }, root as Uint8Array);
  const source = filesApart(studio.place.source, large.source);
  assert.deepStrictEqual((await recover(again.folder, source)).packages, ['acme/gate 1']);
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
  const { studio, large: files, name, publish } = await apart();
  using _ = studio;
  await publish();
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
      ...{ root: root as Uint8Array, source: studio.place.source, apart: counted },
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
