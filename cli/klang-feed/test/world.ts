/** A web for the tests that import this: a server here that answers for every host, as they do on their bad days. */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before } from 'node:test';
import { createWeb } from '../src/validate/web.ts';

export type Serve = (request: IncomingMessage, response: ServerResponse) => void;
let server: Server;
let port = 0;
/** By host and path. What isn't here is a 404. */
export const sites = new Map<string, Serve>();
export const asked: string[] = [];
export const page =
  (title: string, status = 200): Serve =>
  (_, response) =>
    void response.writeHead(status).end(`<title>${title}</title><p>Words.</p>`);
export const json =
  (value: unknown): Serve =>
  (_, response) =>
    void response.writeHead(200).end(JSON.stringify(value));
export const bytes =
  (body: Buffer, etag: string): Serve =>
  (_, response) =>
    void response.writeHead(200, { 'content-length': body.length, etag }).end(body);
export const to =
  (location: string, status = 302): Serve =>
  (_, response) =>
    void response.writeHead(status, { location }).end();

before(async () => {
  server = createServer((request, response) => {
    const [path = ''] = (request.url ?? '').split('?');
    asked.push(`${request.method} ${request.headers.host}${path}`);
    (sites.get(`${request.headers.host}${path}`) ?? page('Nothing', 404))(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

export const WORLD = '140.82.121.4';
/** Where a name leads, if not out into the world. */
export const home = new Map<string, string[]>();
export const web = (more: Parameters<typeof createWeb>[0] = {}) =>
  createWeb({
    // Every name is out in the world but where a test says otherwise, and the wire leads here. Only from the address
    // that was checked: any other is nobody's.
    names: async (name) =>
      home.get(name) ?? (/(?:github\.com|example\.org)$/.test(name) ? [WORLD] : []),
    wire: ({ address }) => ({
      address: address === WORLD ? '127.0.0.1' : '127.0.0.9',
      port,
      secure: false,
    }),
    ...{ gapMs: 0, quietMs: 5000, pageMs: 5000, ...more },
  });
