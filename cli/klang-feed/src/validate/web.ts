/**
 * The web as validation asks it: what a package names is a stranger's word, and the one asking may stand on somebody's own network. So an
 * address on the local network is never asked, also where a name or a redirect leads there; every answer is bounded in
 * size and time; a host hears one question at a time; and it says who asks.
 *
 * Not `fetch`: the address that was checked has to be the one that is connected to, or a name could answer twice. And IPv4
 * alone: at home, every device can have an IPv6 address that looks like anybody's.
 */
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { open } from 'node:fs/promises';
import { type IncomingMessage, request as plainly } from 'node:http';
import { request as securely } from 'node:https';
import { BlockList, isIPv4 } from 'node:net';

/** Who asks: a host that minds can say so by this name. */
const WHO = 'klang-feed-validation/1';
const HOPS = 5;
/** A host that keeps us waiting this often is left alone for the rest of the run. */
const PATIENCE = 3;

const LOCAL = new BlockList();
for (const net of [
  ...['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16'],
  ...['172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.168.0.0/16', '198.18.0.0/15'],
  ...['198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3'],
  // Azure's own, which answers whoever runs there, as GitHub's runners do.
  '168.63.129.16/32',
]) {
  const [address = '', bits] = net.split('/');
  LOCAL.addSubnet(address, Number(bits), 'ipv4');
}
export const isPublic = (address: string): boolean =>
  isIPv4(address) && !LOCAL.check(address, 'ipv4');

/** An address validation won't ask: the package's fault, and not the weather. */
export class Refused extends Error {}
/** It wasn't asked, or couldn't answer, for a reason that says nothing about what was asked. */
export class NotNow extends Error {}
/** A file is larger than it may be, which is as far as it was read. */
export class Larger extends Error {}

interface Place {
  readonly address: string;
  readonly port: number;
  readonly secure: boolean;
}
export interface Answer {
  readonly status: number;
  /** Where it answered from, after its redirects. */
  readonly url: string;
  /** Where it lives now by its own word: as far as its permanent redirects led. A temporary one is no move. */
  readonly home: string;
  readonly header: (name: string) => string | null;
  readonly body: Buffer;
  /** Not cut where we stopped reading. */
  readonly whole: boolean;
}
interface Ask {
  readonly method?: 'GET' | 'HEAD';
  readonly headers?: Readonly<Record<string, string>>;
  /** The most that is read of it. */
  readonly maxBytes?: number;
}
export interface Web {
  /** Its answer, whatever the status. Throws `Refused`, `NotNow`, or what kept it from answering. */
  ask(url: string, o?: Ask): Promise<Answer>;
  /** The digest of a file, downloaded whole, and kept if `into` says where. Throws `Larger`, or why it can't be had. */
  digest(url: string, maxBytes: number, into?: string): Promise<string>;
}
interface Options {
  /** The addresses a name has. */
  readonly names?: (name: string) => Promise<readonly string[]>;
  /** Stands in for the wire in a test: where a place that was checked is found. */
  readonly wire?: (place: Place) => Place;
  /** Between two questions to one host. */
  readonly gapMs?: number;
  /** Without a word. */
  readonly quietMs?: number;
  /** For a page, its redirects and all. */
  readonly pageMs?: number;
  readonly downloadMs?: number;
  /** For everything: what is asked later is not asked. */
  readonly runMs?: number;
}

export function createWeb(o: Options = {}): Web {
  const { gapMs = 250, quietMs = 30_000, pageMs = 60_000 } = o;
  const { downloadMs = 10 * 60_000, runMs = 30 * 60_000, wire = (place) => place } = o;
  const names =
    o.names ??
    (async (name) => (await lookup(name, { all: true, family: 4 })).map(({ address }) => address));
  const end = Date.now() + runMs;
  const turns = new Map<string, Promise<unknown>>();
  const waits = new Map<string, number>();

  /** One at a time per host, with a breath in between. */
  function inTurn<T>(host: string, act: () => Promise<T>): Promise<T> {
    const turn = (turns.get(host) ?? Promise.resolve()).then(act);
    const rest = () => new Promise((resolve) => setTimeout(resolve, gapMs));
    turns.set(host, turn.then(rest, rest));
    return turn;
  }

  /** Where an address leads, once every place its name has is found to be out in the world. */
  async function placed(url: URL): Promise<Place> {
    const secure = url.protocol === 'https:';
    if (!secure && url.protocol !== 'http:') throw new Refused(`${url.protocol} is no web address`);
    if (url.port) throw new Refused('it names a port');
    const name = url.hostname;
    if (name.startsWith('[')) throw new Refused('it names no host');
    const found = isIPv4(name) ? [name] : await names(name);
    const [address] = found;
    if (!address || !found.every(isPublic)) throw new Refused('it leads to a local network');
    return { address, port: secure ? 443 : 80, secure };
  }

  async function once<T>(
    url: URL,
    { method = 'GET', headers = {} }: Ask,
    untilMs: number,
    read: (answer: IncomingMessage) => Promise<T>,
  ): Promise<T> {
    if (Date.now() >= end) throw new NotNow('there was no time left for it');
    if ((waits.get(url.host) ?? 0) >= PATIENCE)
      throw new NotNow(`${url.host} kept us waiting too often`);
    const { address, port, secure } = wire(await placed(url));
    const signal = AbortSignal.timeout(Math.max(1, Math.min(untilMs, end) - Date.now()));
    try {
      return await new Promise<T>((resolve, reject) => {
        const asked = (secure ? securely : plainly)({
          ...{ host: address, port, method, signal, agent: false },
          ...(secure ? { servername: url.hostname } : {}),
          path: `${url.pathname}${url.search}`,
          headers: { host: url.host, 'user-agent': WHO, 'accept-encoding': 'identity', ...headers },
        });
        asked.setTimeout(quietMs, () => asked.destroy(new Error('it stopped answering')));
        asked.on('error', reject);
        asked.on('response', (answer) => {
          answer.on('error', reject);
          read(answer)
            .then(resolve, reject)
            .finally(() => asked.destroy());
        });
        asked.end();
      });
    } catch (error) {
      if (signal.aborted) waits.set(url.host, (waits.get(url.host) ?? 0) + 1);
      throw error;
    }
  }

  /** Follows its redirects, each looked at like the first. */
  async function followed<T>(
    address: string,
    ask: Ask,
    wholeMs: number,
    read: (answer: IncomingMessage, url: URL, home: URL) => Promise<T>,
  ): Promise<T> {
    let url = new URL(address);
    let home = url;
    let forGood = true;
    let { headers = {} } = ask;
    // Spent in its own turns alone: how long it stands in line, before any of its redirects, is not its doing.
    let leftMs = wholeMs;
    for (let hop = 0; hop <= HOPS; hop += 1) {
      const at = url;
      const next = await inTurn(at.host, async () => {
        const from = Date.now();
        const answered = await once(at, { ...ask, headers }, from + leftMs, async (answer) => {
          const { statusCode = 0, headers: told } = answer;
          if (statusCode >= 300 && statusCode < 400 && told.location)
            return { to: new URL(told.location, at), moved: [301, 308].includes(statusCode) };
          return { done: await read(answer, at, home) };
        });
        leftMs -= Date.now() - from;
        return answered;
      });
      if (!('to' in next) || !next.to) return next.done as T;
      // What was meant for one place is nobody else's, nor anyone's on the way there: a token least of all.
      if (next.to.origin !== at.origin) headers = {};
      url = next.to;
      forGood &&= next.moved;
      if (forGood) home = url;
    }
    throw new Error('it leads from one address to the next without end');
  }

  return {
    ask: (url, ask = {}) =>
      followed(url, ask, pageMs, async (answer, at, home) => {
        const { maxBytes = 256 * 1024 } = ask;
        const parts: Buffer[] = [];
        let size = 0;
        for await (const part of answer as AsyncIterable<Buffer>) {
          parts.push(part);
          size += part.length;
          if (size > maxBytes) break;
        }
        return {
          status: answer.statusCode ?? 0,
          url: at.href,
          home: home.href,
          header: (name) => [answer.headers[name] ?? []].flat().join(', ') || null,
          body: Buffer.concat(parts).subarray(0, maxBytes),
          whole: size <= maxBytes,
        };
      }),
    digest: (url, maxBytes, into) =>
      followed(url, {}, downloadMs, async (answer) => {
        if (answer.statusCode !== 200) throw new Error(`it answered ${answer.statusCode}`);
        const hash = createHash('sha256');
        let bytes = 0;
        const file = into === undefined ? null : await open(into, 'wx', 0o600);
        try {
          for await (const part of answer as AsyncIterable<Buffer>) {
            hash.update(part);
            bytes += part.length;
            if (bytes > maxBytes) throw new Larger(`it is larger than ${maxBytes} bytes`);
            await file?.write(part);
          }
        } finally {
          await file?.close();
        }
        const promised = answer.headers['content-length'];
        if (!answer.complete || (promised !== undefined && Number(promised) !== bytes))
          throw new Error('it broke off');
        return hash.digest('hex');
      }),
  };
}

/** What kept it from answering, as a person reads it. */
export const reason = (error: unknown): string => {
  const { code, message, name } = error as NodeJS.ErrnoException;
  if (code === 'ENOTFOUND' || code === 'ENODATA') return 'its name is not known any more';
  if (name === 'AbortError' || name === 'TimeoutError') return 'it did not answer in time';
  return message || String(code ?? error);
};
