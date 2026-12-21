#!/usr/bin/env node
/** The command line of a feed: each command is an owner's verb, with its answer in lines. */
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { FeedProblem, feedId, folderSource, httpsSource } from '@klang-feed/feed';
import { lockKey, makeKey, type PublicKey, pemSigner } from '@klang-feed/feed/write';
import { add } from './add.ts';
import { prepare, sign, sourceOf } from './approve.ts';
import { decide } from './decide.ts';
import { FeedFolder, Wrong } from './folder.ts';
import { testHost } from './host.ts';
import { ask, keepKey, keyFile, keysFolder, publicAt, signerOf } from './keys.ts';
import { look } from './look.ts';
import { type Made, TO_WRITE } from './made.ts';
import { draft } from './new.ts';
import { policyOf } from './offer.ts';
import { folderPlace, publishTo } from './publish.ts';
import { firstRoot, nextRoot, type Signing, signRoot } from './roots.ts';
import { Reports, validate } from './validate/index.ts';
import { isWrong, keepsBack, TOOL, told } from './validate/report.ts';
import { createWeb } from './validate/web.ts';

const HELP = `klang-feed ${TOOL.version}: makes, checks, approves and publishes a feed of plugins

  klang-feed init --name <name>           a new feed in this folder, with its keys
             [--bins <bits>] [--repository <https address>] [--no-passphrase]
  klang-feed new <publisher>/<plugin>     a draft of a package, measured from the plugin's own files
             --file <plugin file>… [--url <its maker's address for it>]… [--picture <file>]…
  klang-feed add <package or folder>…     a package, or a new revision of one, into the feed
             [--file <plugin file>]…      the plugin's own files, for the feed to serve
  klang-feed check                        whether everything in the feed is well made; asks nobody
  klang-feed validate [<id>…]             asks the web too: links, files, newer releases, licences
  klang-feed pause <id> <revision> --from <maker|feed|package|source> --why <reason>
  klang-feed resume <id> <revision>
  klang-feed withdraw <id> <revision> --why <reason>      never again: the package and its files
  klang-feed approve [--key <file>] [--yes] [--unchecked]  shows what would be signed, asks, and signs
  klang-feed publish --to <folder>        the approval, with today's status, for Macs to read
  klang-feed status --at <folder or https address>        what is published, and what waits
  klang-feed root next [--approval <public key>] [--online <public key>] [--key <file>]
  klang-feed root sign --key <file>       one more signature on a root that takes several

Every command takes --feed <folder>; without it, the feed is this folder. "Run your own feed" tells the whole of it.`;

const say = (line = '') => void process.stdout.write(`${line}\n`);
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    ...{ feed: { type: 'string' }, name: { type: 'string' }, bins: { type: 'string' } },
    ...{ repository: { type: 'string' }, 'no-passphrase': { type: 'boolean' } },
    ...{ file: { type: 'string', multiple: true }, from: { type: 'string' } },
    ...{ url: { type: 'string', multiple: true }, picture: { type: 'string', multiple: true } },
    ...{ why: { type: 'string' }, key: { type: 'string' }, yes: { type: 'boolean' } },
    ...{ unchecked: { type: 'boolean' }, to: { type: 'string' }, at: { type: 'string' } },
    ...{ approval: { type: 'string' }, online: { type: 'string' }, reports: { type: 'string' } },
    ...{ help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' } },
  },
} as const);
const [command, ...rest] = positionals;
const folder = new FeedFolder(resolve(values.feed ?? '.'));
/** What validation remembers. It is no part of the feed, and may be kept wherever validation runs. */
const reports = new Reports(resolve(values.reports ?? join(folder.path, 'reports')));
const needs = (value: string | undefined, what: string): string => {
  if (value === undefined) throw new Wrong(`Say ${what}. “klang-feed --help” has every command.`);
  return value;
};
const offered = async () => {
  const last = (await folder.approvals()).at(-1);
  return new Map(
    Object.entries(last ? policyOf(last).packages : {}).map(([id, each]) => [id, each.offered]),
  );
};
const id = async () => feedId((await folder.roots())[0] as Uint8Array);

async function init(): Promise<void> {
  const name = needs(values.name, 'what the feed is called: --name');
  const bits = Number(values.bins ?? 8);
  const passphrase = values['no-passphrase']
    ? undefined
    : (await ask('A passphrase for the root and approval keys (empty: none): ', true)) || undefined;
  const [root, approval] = [makeKey('p256'), makeKey('p256')];
  const online = makeKey('ed25519');
  const signer = pemSigner(root);
  const one = (key: PublicKey) => ({ keys: [key], threshold: 1 });
  const first = await firstRoot({
    ...{ name, signers: [signer], at: Date.now() },
    keepers: {
      ...{ root: one(signer.public), approval: one(pemSigner(approval).public) },
      online: pemSigner(online).public,
    },
  });
  const feed = feedId(first);
  await folder.begin(
    { format: 'klang-feed-folder/1', bits, repository: values.repository ?? null, licences: [] },
    first,
  );
  const locked = (pem: string) => (passphrase === undefined ? pem : lockKey(pem, passphrase));
  await keepKey(keyFile(feed, 'root'), locked(root));
  await keepKey(keyFile(feed, 'approval'), locked(approval));
  // It signs every day with nobody there, so a passphrase would lie beside it.
  await keepKey(keyFile(feed, 'online'), online);
  say(`${name} is a feed, in ${folder.path}.`);
  say(`Its identity: ${feed}`);
  say(
    `Its keys: ${keysFolder(feed)}. Copy them somewhere safe: without them nobody can change it.`,
  );
}

/** What stops, or only warns, of every package's form. */
async function check(): Promise<boolean> {
  const { reports: all } = await validate({
    ...{ folder, web: null, now: new Date(), offered: await offered() },
    reports: null,
  });
  const wrong = all.flatMap((each) =>
    each.checks
      .filter(isWrong)
      .map((one) => ({ stops: one.outcome === 'stops', line: `${each.package}: ${told(one)}` })),
  );
  for (const { line } of wrong) say(line);
  // An approval would find these as well: revisions that were changed, or don't rise.
  if (!wrong.some(({ stops }) => stops)) await prepare(folder, { at: Date.now(), source: null });
  say(`${all.length} packages, ${wrong.length} findings.`);
  return !wrong.some(({ stops }) => stops);
}

async function approve(): Promise<void> {
  const at = Date.now();
  const source = await sourceOf(folder);
  const prepared = await prepare(folder, { at, source });
  const { lines, changed } = prepared.changes;
  if (!lines.length) say('Nothing changed. Approving again renews it for six months.');
  for (const line of lines) say(line);
  if (changed.length && !values.unchecked) {
    say(`Validating ${changed.join(', ')} …`);
    const { reports: all } = await validate({
      ...{ folder, reports, web: createWeb(), now: new Date(), offered: await offered() },
      ...{ ids: changed, token: process.env.GITHUB_TOKEN },
    });
    const doubts: string[] = [];
    const isOffered = ({ id, revision }: Made) =>
      prepared.offer.policy.packages[id]?.offered === revision;
    for (const one of prepared.offer.made) {
      const report = all.find((each) => each.package === one.id && each.revision === one.revision);
      if (!changed.includes(one.id) || !report || !isOffered(one)) continue;
      doubts.push(...keepsBack(report, one.digest, new Date()).map((why) => `${one.id}: ${why}`));
      // What a person accepted before is theirs to see again, now that they say yes to the whole.
      for (const each of report.checks) if (each.accepted) say(`  ${one.id}: ${told(each)}`);
    }
    if (doubts.length)
      throw new Wrong(
        `Not approved:\n${doubts.join('\n')}\nMend it, accept a warning in feed/decisions.json, or approve what nobody could check with --unchecked.`,
      );
  } else if (changed.length) say('Nobody asked whether its links, files and licences are right.');
  if (!values.yes && !/^y(es)?$/i.test(await ask('Approve this? (yes/no) '))) {
    say('Nothing was signed.');
    return;
  }
  const { number } = await sign(folder, prepared, [
    await signerOf(await id(), 'approval', values.key),
  ]);
  say(`Approval ${number} is signed. “klang-feed publish” puts it out.`);
}

const rooted = ({ number, done }: Signing) =>
  say(done ? `Root ${number} counts now.` : `Root ${number} waits for more signatures.`);

async function run(): Promise<boolean> {
  switch (command) {
    case 'init':
      await init();
      return true;
    case 'new': {
      const [files, urls] = [values.file ?? [], values.url ?? []];
      if (urls.length && urls.length !== files.length)
        throw new Wrong('Give each --file its --url, in the same order, or none of them.');
      const made = await draft(folder, {
        id: needs(rest[0], 'which plugin: <publisher>/<plugin>'),
        files: files.map((path, index) => ({ path: resolve(path), url: urls[index] ?? null })),
        ...{ pictures: (values.picture ?? []).map((path) => resolve(path)), now: new Date() },
        host: await testHost(),
      });
      say(`A draft of ${made.manifest.id}, revision ${made.manifest.revision}: ${made.folder}`);
      for (const each of made.notes) say(`  ${each}`);
      say(`Write what says “${TO_WRITE}” in its manifest.json. Then:`);
      const own = files.filter((_, index) => !urls[index]).map((path) => ` --file ${path}`);
      say(`  klang-feed add ${made.folder}${own.join('')}`);
      return true;
    }
    case 'add': {
      if (!rest.length) needs(undefined, 'which package');
      for (const from of rest) {
        const added = await add(folder, resolve(from), { files: values.file ?? [] });
        say(`${added.id}, revision ${added.revision}, is in the feed’s folder.`);
      }
      return true;
    }
    case 'check':
      return check();
    case 'validate': {
      const { reports: all } = await validate({
        ...{ folder, reports, web: createWeb(), now: new Date(), offered: await offered() },
        ...{ ids: rest.length ? rest : undefined, token: process.env.GITHUB_TOKEN },
        tell: (lines) => lines.forEach(say),
      });
      const wrong = all.filter(({ checks }) => checks.some(isWrong)).length;
      say(
        `${all.length} packages, ${wrong} with something wrong. The reports are in ${reports.path}.`,
      );
      return wrong === 0;
    }
    case 'pause':
    case 'resume':
    case 'withdraw':
      say(await decide(folder, command, rest, values));
      return true;
    case 'approve':
      await approve();
      return true;
    case 'publish': {
      const to = resolve(needs(values.to, 'where: --to <folder>'));
      const online = await signerOf(await id(), 'online', values.key);
      const out = await publishTo(folder, { ...folderPlace(to), online, reports });
      say(
        `Approval ${out.approval} is out, with ${out.offered} packages, until ${out.expires.slice(0, 10)}.`,
      );
      say('Publish again every day: what a Mac may install from is never older than a week.');
      return true;
    }
    case 'status': {
      const at = needs(values.at, 'where it is published: --at <folder or https address>');
      const source = /^https?:/.test(at) ? httpsSource(at) : folderSource(resolve(at));
      const root = (await folder.roots())[0] as Uint8Array;
      const seen = await look({ root, source, folder, now: Date.now(), whole: true });
      say(`${seen.name}, approval ${seen.approval}: ${seen.offered.length} packages`);
      for (const each of seen.offered) say(`  ${each}`);
      for (const each of seen.paused) say(`paused: ${each}`);
      for (const each of seen.waiting) say(`waits for an approval: ${each}`);
      for (const each of seen.problems) say(`! ${each}`);
      return seen.problems.length === 0;
    }
    case 'root': {
      if (rest[0] === 'sign') {
        rooted(await signRoot(folder, await signerOf(await id(), 'root', values.key)));
        return true;
      }
      if (rest[0] !== 'next') needs(undefined, '“root next” or “root sign”');
      const named = async (path?: string) => (path ? publicAt(resolve(path)) : undefined);
      rooted(
        await nextRoot(folder, {
          ...{ approval: await named(values.approval), online: await named(values.online) },
          ...{ signer: await signerOf(await id(), 'root', values.key), at: Date.now() },
        }),
      );
      return true;
    }
    default:
      say(HELP);
      return command === undefined || values.help === true;
  }
}

try {
  if (values.version) say(TOOL.version);
  else if (values.help) say(HELP);
  else process.exitCode = (await run()) ? 0 : 1;
} catch (error) {
  // What a person can mend is said in a line. Anything else is this program's fault, and says where.
  const known = error instanceof Wrong || error instanceof FeedProblem;
  process.stderr.write(`${known ? error.message : ((error as Error).stack ?? error)}\n`);
  process.exitCode = 1;
}
