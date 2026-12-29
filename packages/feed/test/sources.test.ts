import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  FeedProblem,
  fetchInto,
  folderSource,
  folderTrust,
  httpsSource,
  openFeed,
} from '../src/index.ts';
import { memoryTrust } from '../src/write/index.ts';
import { made, outWith } from './making.ts';

const folder = mkdtempSync(join(tmpdir(), 'klang-feed-sources-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const signal = new AbortController().signal;
const kind = (work: Promise<unknown>) =>
  work.then(
    () => 'nothing',
    (error) => (error instanceof FeedProblem ? error.kind : 'another'),
  );
const text = async (stream: ReadableStream<Uint8Array> | 'missing') =>
  stream === 'missing' ? stream : Buffer.concat(await Array.fromAsync(stream)).toString();

async function serving(answer: (request: IncomingMessage, response: ServerResponse) => void) {
  const server = createServer(answer).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}/feed`,
    [Symbol.asyncDispose]: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, 'close');
    },
  };
}

describe('a folder', () => {
  test('gives a file, says when it is the same or missing, and refuses a long one', async () => {
    writeFileSync(join(folder, 'policy.json'), 'hello');
    const source = folderSource(folder);
    const got = await source.get('policy.json', { most: 5, signal });
    if (typeof got === 'string') throw new Error(got);
    assert.strictEqual(Buffer.from(got.bytes).toString(), 'hello');
    const etag = got.etag as string;
    assert.strictEqual(await source.get('policy.json', { etag, most: 5, signal }), 'unchanged');
    assert.strictEqual(await source.get('no/such.json', { most: 5, signal }), 'missing');
    assert.strictEqual(await kind(source.get('policy.json', { most: 4, signal })), 'too-large');
    assert.strictEqual(
      await text(await source.stream('policy.json', { from: 2, most: 5, signal })),
      'llo',
    );
    const long = await source.stream('policy.json', { most: 4, signal });
    assert.strictEqual(await kind(text(long)), 'too-large');
  });

  test('gives nothing from outside it', async () => {
    const source = folderSource(folder);
    symlinkSync('/etc/hosts', join(folder, 'hosts'));
    for (const path of ['../x', 'a/../../x', '/etc/hosts', 'a//b', 'a/./b', ''])
      assert.strictEqual(await kind(source.get(path, { most: 9, signal })), 'malformed', path);
    assert.strictEqual(await kind(source.get('hosts', { most: 1e6, signal })), 'malformed');
    // A pipe would be waited on for ever.
    execFileSync('/usr/bin/mkfifo', [join(folder, 'pipe')]);
    assert.strictEqual(await kind(source.get('pipe', { most: 9, signal })), 'malformed');
    assert.strictEqual(await kind(source.stream('pipe', { most: 9, signal })), 'malformed');
  });
});

describe('an address', () => {
  test('gives a file, a part of one, and says when it is the same or missing', async () => {
    const asked: IncomingMessage[] = [];
    await using server = await serving((request, response) => {
      asked.push(request);
      if (request.url !== '/feed/a/b.json') return void response.writeHead(404).end();
      if (request.headers['if-none-match'] === '"1"') return void response.writeHead(304).end();
      const from = Number(/bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
      response.writeHead(from ? 206 : 200, { etag: '"1"' }).end('hello'.slice(from));
    });
    const source = httpsSource(server.address, { headers: { authorization: 'Bearer x' } });
    const got = await source.get('a/b.json', { most: 5, signal });
    if (typeof got === 'string') throw new Error(got);
    assert.deepStrictEqual([Buffer.from(got.bytes).toString(), got.etag], ['hello', '"1"']);
    assert.strictEqual(asked[0]?.headers.authorization, 'Bearer x');
    assert.strictEqual(await source.get('a/b.json', { etag: '"1"', most: 5, signal }), 'unchanged');
    assert.strictEqual(await source.get('gone', { most: 5, signal }), 'missing');
    assert.strictEqual(await kind(source.get('a/b.json', { most: 4, signal })), 'too-large');
    assert.strictEqual(
      await text(await source.stream('a/b.json', { from: 3, most: 5, signal })),
      'lo',
    );
  });

  test('a host that ignores where to begin gives no wrong file', async () => {
    await using server = await serving((_, response) => void response.writeHead(200).end('hello'));
    const source = httpsSource(server.address);
    assert.strictEqual(await kind(source.stream('a', { from: 3, most: 5, signal })), 'another');
  });

  test('a person’s token goes nowhere else', async () => {
    const reached: string[] = [];
    await using other = await serving((request, response) => {
      reached.push(String(request.headers.authorization));
      response.end('hello');
    });
    await using server = await serving(
      (_, response) => void response.writeHead(302, { location: `${other.address}/x` }).end(),
    );
    const headers = { authorization: 'Bearer x' };
    await assert.rejects(httpsSource(server.address, { headers }).get('a', { most: 9, signal }));
    assert.deepStrictEqual(reached, []);
    // A public feed may move a file.
    await httpsSource(server.address).get('a', { most: 9, signal });
    assert.deepStrictEqual(reached, ['undefined']);
  });

  test('may take long over a long file, and is never waited on for ever', async () => {
    const part = Buffer.alloc(40 * 1024, 'x');
    await using server = await serving(async (request, response) => {
      const [, count = '0', each = '0', size = '0'] =
        /(\d+)-(\d+)-(\d+)$/.exec(request.url ?? '') ?? [];
      response.writeHead(200);
      for (let index = 0; index < Number(count) && !response.destroyed; index += 1) {
        response.write(part.subarray(0, Number(size)));
        await sleep(Number(each));
      }
      response.end();
    });
    const source = httpsSource(server.address, { timeoutMs: 300 });
    const read = async (path: string) =>
      (await text(await source.stream(path, { most: 1e9, signal }))).length;
    // Three times as long as an answer may be quiet, and never quiet.
    assert.strictEqual(await read('18-50-40960'), 18 * 40_960);
    // Quiet halfway, and a drip that would hold the feed for a day.
    await assert.rejects(read('2-2000-40960'), /quiet for too long/);
    await assert.rejects(read('200-20-1'), /quiet for too long/);
    await assert.rejects(source.get('2-2000-40960', { most: 1e6, signal }), /quiet for too long/);
  });

  test('is never followed to one that isn’t https', async () => {
    const moved = async () =>
      Object.defineProperty(new Response('hello'), 'url', { value: 'http://example.org/x' });
    const source = httpsSource('https://example.org/feed', { fetch: moved });
    await assert.rejects(source.get('a', { most: 9, signal }), /isn’t https/);
  });

  test('that gives more than was signed doesn’t fill the disk', async () => {
    let given = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(into) {
        given += 1024;
        if (given > 1e6) into.close();
        else into.enqueue(new Uint8Array(1024));
      },
    });
    const at = mkdtempSync(join(folder, 'endless-'));
    const want = { bytes: 4096, sha256: '0'.repeat(64) };
    assert.strictEqual(await kind(fetchInto(endless, join(at, 'x'), want, signal)), 'digest');
    assert.ok(given < 100_000);
    assert.deepStrictEqual(readdirSync(at), []);
  });

  test('is one over https, with nothing hidden in it', () => {
    for (const address of [
      ...['http://example.org/feed', 'ftp://example.org/', 'https://me:x@example.org/'],
      ...['https://example.org/?token=x', 'https://example.org/#x', 'file:///tmp'],
    ])
      assert.throws(() => httpsSource(address), address);
    httpsSource('https://example.org/feed');
  });

  test('is asked again where it was only busy, and not for ever', async () => {
    const asked: string[] = [];
    let busy = 2;
    await using server = await serving((request, response) => {
      asked.push(String(request.headers.range ?? request.headers['if-none-match'] ?? 'whole'));
      if (busy-- > 0) return void response.writeHead(asked.length % 2 ? 503 : 429).end('later');
      response.writeHead(request.headers.range ? 206 : 200).end('hello');
    });
    const source = httpsSource(server.address, { pauses: [1, 1] });
    const got = await source.get('a', { etag: '"1"', most: 5, signal });
    assert.ok(typeof got === 'object');
    assert.deepStrictEqual(asked.splice(0), ['"1"', '"1"', '"1"']);
    busy = 1;
    assert.strictEqual(await text(await source.stream('a', { from: 2, most: 9, signal })), 'hello');
    assert.deepStrictEqual(asked.splice(0), ['bytes=2-', 'bytes=2-']);
    busy = 9;
    await assert.rejects(source.get('a', { most: 5, signal }), /answered 503/);
    assert.strictEqual(asked.length, 3);
    // Who stops waiting waits no longer.
    const stop = AbortSignal.timeout(20);
    const slow = httpsSource(server.address, { pauses: [60_000] });
    await assert.rejects(slow.get('a', { most: 5, signal: stop }), { name: 'AbortError' });
  });

  test('a feed that can’t be reached is no feed that is wrong', async () => {
    using feed = await outWith(await made('acme/gate'));
    const root = feed.roots[0] as Uint8Array;
    const trust = memoryTrust();
    const clock = () => feed.at;
    let working = true;
    await using server = await serving((request, response) => {
      const path = join(feed.folder, String(request.url).slice('/feed/'.length));
      if (!working) return void response.writeHead(503).end();
      try {
        response.end(readFileSync(path));
      } catch {
        response.writeHead(404).end();
      }
    });
    const mac = openFeed({
      root,
      trust,
      clock,
      floor: null,
      built: null,
      source: httpsSource(server.address, { pauses: [1] }),
    });
    const offered = () => mac.read(async (view) => (await view.offered()).length);
    assert.strictEqual(await offered(), 1);
    working = false;
    assert.strictEqual(await kind(offered()), 'another');
    await assert.rejects(offered(), /answered 503/);
    working = true;
    assert.strictEqual(await offered(), 1);
  });
});

describe('what a Mac trusts', () => {
  const feed = 'ab'.repeat(32);
  const trusted = (text: string) => ({
    files: new Map([['root', { role: 'root', bytes: new Uint8Array(Buffer.from(text)) }]]),
    remembered: { approval: 3, withdrawn: ['x'], unfit: [{ id: 'acme/gate', revision: 1 }] },
  });

  test('is kept as it was, whole, and one feed’s is not another’s', async () => {
    const at = join(folder, 'trust');
    const trust = folderTrust(at);
    assert.strictEqual(await trust.load(feed), null);
    await trust.save(feed, trusted('one'));
    await trust.save(feed, trusted('two'));
    assert.deepStrictEqual(await folderTrust(at).load(feed), trusted('two'));
    assert.strictEqual(await trust.load('cd'.repeat(32)), null);
    assert.deepStrictEqual(readdirSync(at), [`${feed}.json`]);
    await assert.rejects(trust.load('../x'));
  });

  test('a damaged one is said, never begun again in silence', async () => {
    const at = join(folder, 'damaged');
    const trust = folderTrust(at);
    await trust.save(feed, trusted('one'));
    writeFileSync(join(at, `${feed}.json`), '{"format":"klang-trust/1"');
    await assert.rejects(trust.load(feed), /damaged/);
    // Unless its reader says so: then the file stays to look at, and the reader hears of it.
    const aside: string[] = [];
    const again = folderTrust(at, { beginAgain: (path) => aside.push(path) });
    assert.strictEqual(await again.load(feed), null);
    assert.deepStrictEqual(aside, [join(at, `${feed}.json.damaged`)]);
    assert.deepStrictEqual(readdirSync(at), [`${feed}.json.damaged`]);
  });

  test('is held by one at a time, and a wait can be given up', async () => {
    const trust = folderTrust(join(folder, 'held'));
    const release = await trust.hold(feed, signal);
    await assert.rejects(folderTrust(join(folder, 'held')).hold(feed, AbortSignal.timeout(120)));
    const next = trust.hold(feed, signal);
    await release();
    await (await next)();
  });
});
