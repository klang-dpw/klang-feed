/** The command line of a feed: each command is an owner's verb, with its answer in lines. */
import { appendFileSync, writeFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { FeedProblem, feedId, filesApart, folderSource, httpsSource } from '@klang-feed/feed';
import {
  lockKey,
  makeKey,
  NotWritten,
  type PublicKey,
  pemSigner,
  readRoot,
} from '@klang-feed/feed/write';
import { PackageProblem, plain } from '@klang-feed/package';
import { ContentsProblem } from '@klang-feed/verify';
import { add } from './add.ts';
import { prepare, sign } from './approve.ts';
import { lookForNewer, measureNewer, take } from './bot.ts';
import { rootChanges } from './changes.ts';
import { check, noPauses } from './check.ts';
import { isMerged, sourceOf } from './commit.ts';
import { decide } from './decide.ts';
import { doubtsOf } from './doubt.ts';
import { controls, pictureOf, saves } from './examples/index.ts';
import { readMidi, scoreOf, textOf, writeMidi } from './examples/midi.ts';
import { letItself } from './fit.ts';
import { FeedFolder, Wrong } from './folder.ts';
import { gate } from './gate.ts';
import { historyIn } from './git.ts';
import { testHost } from './host.ts';
import {
  ask,
  askNew,
  hasKey,
  keepKey,
  keepProgram,
  keyFile,
  keysFolder,
  publicAt,
  type Role,
  signerAt,
  signerOf,
} from './keys.ts';
import { goneIn, look, waitingIn } from './look.ts';
import { TO_WRITE } from './made.ts';
import { draft } from './new.ts';
import { policyOf } from './offer.ts';
import { whoseIn, writePages, wrongInOpen } from './open.ts';
import { beginPage, buildPage } from './page.ts';
import { publishTo, servedFrom } from './publish.ts';
import { recover } from './recover.ts';
import { isRelease, readAt, releaseNamed, releaseStore, upload } from './releases.ts';
import { firstRoot, newKey, nextRoot, type Signing, signRoot } from './roots.ts';
import { brake, Reports, validate } from './validate/index.ts';
import { isWrong, type Report, TOOL, told, toldOf } from './validate/report.ts';
import { createWeb } from './validate/web.ts';
import { validatorsIn } from './validators.ts';
import { commentOf, cut, passes, verdict } from './verdict.ts';
import {
  acceptedLines,
  counted,
  overview,
  readThrough,
  refusal,
  stepOf,
  Window,
} from './window.ts';
import { leaveAll } from './work.ts';

const HELP = `klang-feed ${TOOL.version}: makes, checks, approves and publishes a feed of plugins

  klang-feed init --name <name>           a new feed in this folder, with its keys
             [--bins <bits>] [--repository <https address>] [--no-passphrase]
             [--root <key>]… [--threshold <n>] [--approval <public key>] [--online <public key>]   with keys of yours
  klang-feed new <publisher>/<plugin>     a draft of a package, measured from the plugin's own files
             --file <plugin file>… [--url <its maker's address for it>]… [--picture <file>]…
             without --file: the last one again, to mend its words
  klang-feed page <id>                    its page, from page/page.json: a draft of the next package, with each sound made anew
                                          whose recipe, music or plugin changed. Runs the plugin, as you
                                          without a page.json yet: writes it, from the page it has
             [--no-recording]                    of the sounds that there are: runs nothing
             [--controls [--plugin <name>]]      only says what its controls are, and what they say
             [--window <file.webp> [--plugin <name>]]   only takes a picture of its window, as it opens
             [--saves <name.vst3.state> [--plugin <name>]]   only keeps what that format of it saves, for a sound's “state”
  klang-feed notes <file>                 the notes of a MIDI file, as text
             [--to <file.mid>]            and a text, or anybody's MIDI file, as the feed has one
  klang-feed add <package or folder>…     a package, or a new revision of one, into the feed
             [--file <plugin file>]…      the plugin's own files, for the feed to serve
  klang-feed check                        whether everything in the feed is well made; works offline
  klang-feed pages [<id>…]                a page for each plugin, and the list of them, for people to browse
  klang-feed validate [<id>…]             asks the web too: links, files, newer releases, licences
             [--open]                     opens the plugins' files too, and compares what is in them. Runs nothing of them
             [--try]                      runs them besides, as you: only on a Mac you can throw away, or of makers you trust
             [--validators <folder>]      and asks pluginval, vst3-validator and clap-validator in it, and Apple's auval: only on
                                          a Mac you can throw away, as it puts Audio Units among that Mac's own
             [--news]                     says only what is new since the last time
             GITHUB_TOKEN=…               asks GitHub as you, which answers many more questions an hour
  klang-feed pause <id> <revision> --why <reason> [--from <maker|feed|package|source>]
             [--since <time>]             where it is out already: when that began
  klang-feed resume <id> <revision>
             [--since <time>]             that one too, which began then: “status” says when, where this folder doesn't
  klang-feed withdraw <id> <revision> --why <reason>      never again: the package and its files
  klang-feed newer                        which plugins have a newer release
  klang-feed newer <id> --to <file>       brings it and measures it. Loads what is in it, as “new” does
  klang-feed take <file> <id>             that, as the next revision of its plugin
             [--to <folder>]              branch.txt, title.txt and body.md, for a pull request
  klang-feed tried <report>…              what Macs elsewhere found, for “fit” and “approve” here
  klang-feed fit <id>                     lets its newest revision install by itself, where its report shows it may
  klang-feed approve [--key <file>]       shows what would be signed, asks, and signs
             [--yes]                      without asking you
             [--record <file>]            keeps all it shows in that file, value by value, and how it ended
             [--unchecked]                without asking the web, where it can't be reached
             [--not-withdrawn <digest>]…  what was withdrawn by mistake
  klang-feed upload --files <owner/name@tag>              what the approval has the feed serve, into that GitHub release.
                                          Before publishing, with GITHUB_TOKEN
  klang-feed publish --to <folder>        the approval, with today's status, for Macs to read
             [--repair]                   compares every file that lies there, and mends it
             [--history]                  that folder is a clone: every word of ours it ever held is put back
             [--files <owner/name@tag>]   its large files lie in that GitHub release. A new approval waits until all are there
  klang-feed status --at <folder or https address>        what is published, and what waits
             [--identity <identity>]      from anywhere else than the feed's own folder
             [--within <hours>]           for a watcher: it is wrong, too, if it wasn't published since then
             [--files <owner/name@tag, folder or https address>]   where its large files lie, if not there
  klang-feed recover --from <folder or https address>     an old copy of this folder, up to what is published
             [--files <owner/name@tag, folder or https address>]   where its large files lie, if not there
  klang-feed gate --base <commit> --head <commit> --author <name> --author-id <number>   whether a proposal to an open feed may be merged
             [--open] [--try [--validators <folder>]]   with its files opened, and run, as “validate” does
             [--to <file>]                what was found, for “klang-feed comment”
             [--report <file>]            the whole report, for “klang-feed tried”
  klang-feed comment <file>…              what one or more of those say, in one comment. Ends with 1 where it may not
  klang-feed root next [--key <file>]     the next root: once a year. Shows it, and asks, as “root sign” does
             [--new <root|approval|online>]  with a new key, made and kept here; a new root key in the place of the one that signs
             [--approval <public key>] [--online <public key>]   with a key of yours
             [--root <public key>]… [--threshold <n>]            the root's keys from now on, all of them
  klang-feed root show                    the feed's identity, and who signs what
  klang-feed root sign --key <file>       one more signature on a root that takes several

Every command takes --feed <folder>; without it, the feed is this folder. It ends with 0 when all is well, 1 when
something is wrong, and 2 when something couldn't be asked. "Run your own feed" tells the whole of it.`;

const [RIGHT, WRONG, UNSURE] = [0, 1, 2];
const many = (count: number, what: string) => `${count} ${what}${count === 1 ? '' : 's'}`;

// Whoever reads it may have read enough (`| head`).
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE') throw error;
});
const say = (line = '') => void process.stdout.write(`${plain(line)}\n`);
const help = () => void process.stdout.write(`${HELP}\n`);
const sentence = (said: string) => (/[.!?]$/.test(said) ? said : `${said}.`);
/** What that says of one command; all of it, where there is none of that name. */
function helpWith(command: string): void {
  const [, commands = '', end] = HELP.split('\n\n');
  const its = commands
    .split(/\n(?= {2}klang-feed )/)
    .filter((each) => each.split(/\s+/)[2] === command);
  if (its.length) process.stdout.write(`${its.join('\n')}\n\n${end}\n`);
  else help();
}
const parse = () =>
  parseArgs({
    allowPositionals: true,
    options: {
      ...{ feed: { type: 'string' }, name: { type: 'string' }, bins: { type: 'string' } },
      ...{ repository: { type: 'string' }, 'no-passphrase': { type: 'boolean' } },
      ...{ file: { type: 'string', multiple: true }, from: { type: 'string' } },
      ...{ url: { type: 'string', multiple: true }, picture: { type: 'string', multiple: true } },
      ...{ why: { type: 'string' }, key: { type: 'string' }, yes: { type: 'boolean' } },
      ...{ unchecked: { type: 'boolean' }, to: { type: 'string' }, at: { type: 'string' } },
      ...{ approval: { type: 'string' }, online: { type: 'string' }, reports: { type: 'string' } },
      ...{
        new: { type: 'string' },
        news: { type: 'boolean' },
        open: { type: 'boolean' },
        base: { type: 'string' },
        head: { type: 'string' },
        author: { type: 'string' },
        'author-id': { type: 'string' },
        report: { type: 'string' },
        record: { type: 'string' },
        try: { type: 'boolean' },
        validators: { type: 'string' },
        repair: { type: 'boolean' },
        history: { type: 'boolean' },
        files: { type: 'string' },
        since: { type: 'string', multiple: true },
      },
      ...{
        identity: { type: 'string' },
        within: { type: 'string' },
        'not-withdrawn': { type: 'string', multiple: true },
      },
      ...{ root: { type: 'string', multiple: true }, threshold: { type: 'string' } },
      ...{ controls: { type: 'boolean' }, plugin: { type: 'string' }, window: { type: 'string' } },
      saves: { type: 'string' },
      ...{ 'no-recording': { type: 'boolean' } },
      ...{ help: { type: 'boolean', short: 'h' }, version: { type: 'boolean' } },
    },
  } as const);
/** How many words come after a command; one that isn't here takes as many as there are. */
const WORDS: Readonly<Record<string, number>> = {
  ...{
    init: 0,
    new: 1,
    page: 1,
    notes: 1,
    check: 0,
    approve: 0,
    publish: 0,
    status: 0,
    recover: 0,
    root: 1,
  },
  ...{ gate: 0, fit: 1, take: 2 },
  ...{ pause: 2, resume: 2, withdraw: 2 },
};
/** What was typed. What nothing takes is said, as it would be left out without a word. */
function typed() {
  try {
    const all = parse();
    const [command = '', ...rest] = all.positionals;
    const more = rest.slice(WORDS[command] ?? rest.length);
    if (!more.length) return all;
    throw new Error(
      `Nothing takes “${more.join(' ')}”. Each file has its own --file, as each address its --url.`,
    );
  } catch (error) {
    const { code = '', message } = error as NodeJS.ErrnoException;
    // Node goes on about what else it could have been.
    const said = code.startsWith('ERR_PARSE_ARGS') ? `${message.split('. ')[0]}.` : message;
    process.stderr.write(`${plain(said)} “klang-feed --help” has every command.\n`);
    process.exit(WRONG);
  }
}
const { positionals, values } = typed();
const [command, ...rest] = positionals;
const folder = new FeedFolder(resolve(values.feed ?? '.'));
/** What validation remembers. It is no part of the feed, and may be kept wherever validation runs. */
const reports = new Reports(resolve(values.reports ?? join(folder.path, 'reports')));
const needs = (value: string | undefined, what: string): string => {
  if (value === undefined) throw new Wrong(`Say ${what}. “klang-feed --help” has every command.`);
  return value;
};
/** The makers' own validators, where somebody says where they are. */
const asked = async () => {
  if (values.validators === undefined) return undefined;
  if (!values.try) throw new Wrong('--validators runs plug-ins, as --try does: say both.');
  return validatorsIn(resolve(values.validators));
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
  const { bins, repository } = values;
  const settings = {
    ...(bins === undefined ? {} : { bits: Number(bins) }),
    ...(repository === undefined ? {} : { repository }),
  };
  await folder.mayBegin(settings);
  const passphrase =
    values['no-passphrase'] || (values.root && values.approval)
      ? undefined
      : await askNew('the root and approval keys');
  // Those that somebody has already, on hardware say, are used; the others are made here.
  const holders = await Promise.all(
    (values.root ?? []).map((path) => signerAt(resolve(path), 'root')),
  );
  const made = {
    root: holders.length ? null : makeKey('p256'),
    approval: values.approval ? null : makeKey('p256'),
    online: values.online ? null : makeKey('ed25519'),
  };
  const signers = made.root ? [pemSigner(made.root)] : holders;
  const publicOf = async (pem: string | null, path?: string): Promise<PublicKey> =>
    pem ? pemSigner(pem).public : publicAt(resolve(path as string));
  const first = await firstRoot({
    ...{ name, signers, at: Date.now() },
    keepers: {
      root: { keys: signers.map((each) => each.public), threshold: thresholdOf(signers.length, 1) },
      approval: { keys: [await publicOf(made.approval, values.approval)], threshold: 1 },
      online: await publicOf(made.online, values.online),
    },
  });
  const feed = feedId(first);
  for (const role of ['root', 'approval', 'online'] as const) {
    const pem = made[role];
    if (!pem) continue;
    // The online one signs every day with nobody there, so a passphrase would lie beside it.
    const open = role === 'online' || passphrase === undefined;
    await keepKey(keyFile(feed, role), open ? pem : lockKey(pem, passphrase));
  }
  // Last: a feed whose keys were never kept would be dead from its first day.
  await folder.begin(settings, first);
  // One of several is nobody's by itself: each holder says which is theirs.
  const [root] = values.root?.length === 1 ? values.root : [];
  await found(feed, { root, approval: values.approval, online: values.online }, null);
  say(`${name} is a feed, in ${folder.path}.`);
  say(`Its identity: ${feed}`);
  if (Object.values(made).some((pem) => pem))
    say(
      `Its keys: ${keysFolder(feed)}. Copy them somewhere safe: without them nobody can change it.`,
    );
  if (values.root || values.approval || values.online)
    for (const line of rootChanges(null, first)) say(line);
}
/** Keeps the way to sign of whoever named a key that is behind a program, and tells of one that is elsewhere. */
async function found(
  feed: string,
  keys: Partial<Record<Role, string | undefined>>,
  last: number | null,
): Promise<void> {
  for (const role of ['root', 'approval', 'online'] as const) {
    const path = keys[role];
    if (path && !(await keepProgram(feed, role, resolve(path), last)))
      say(`Say where the ${role} key is each time you sign: --key <file>.`);
  }
}
/** How many of a root's keys it takes. */
function thresholdOf(keys: number, otherwise: number): number {
  const threshold = Number(values.threshold ?? Math.min(otherwise, keys));
  if (!Number.isInteger(threshold) || threshold < 1 || threshold > keys)
    throw new Wrong(`--threshold is how many of the ${many(keys, 'root key')} it takes to sign.`);
  return threshold;
}

/** What stops, or only warns, of every package's form. */
async function checked(): Promise<number> {
  const { packages, wrong } = await check(folder, await offered());
  for (const { line } of wrong) say(line);
  say(`${many(packages, 'package')}, ${many(wrong.length, 'finding')}.`);
  return wrong.some(({ stops }) => stops) ? WRONG : RIGHT;
}

/** A person's yes, or the one they gave beforehand. */
const agreed = async (question: string): Promise<boolean> =>
  values.yes === true || /^y(es)?$/i.test(await ask(`${question} (yes/no) `, { instead: '--yes' }));

/** What a command does first where somebody stops it half way. */
let stopped = () => {};
/** Everything an approval shows, for a person in a window or line by line, and for the file that keeps it. */
function telling() {
  const { stdin, stdout } = process;
  const window = stdin.isTTY && stdout.isTTY && !values.yes ? new Window(stdout) : null;
  const kept = values.record === undefined ? null : resolve(values.record);
  // An approval is made of what is committed: a file left there would hold up this one, and the next.
  if (kept && !relative(folder.path, kept).startsWith('..'))
    throw new Wrong('Keep the --record outside the feed’s folder.');
  if (kept) writeFileSync(kept, '');
  const all: string[] = [];
  let isLost = false;
  const keep = (line: string) => {
    all.push(plain(line));
    if (!kept || isLost) return;
    try {
      appendFileSync(kept, `${plain(line)}\n`);
    } catch (error) {
      // What is signed is signed, whether or not this could be kept.
      isLost = true;
      process.stderr.write(`${plain(`${kept} can’t be kept: ${(error as Error).message}`)}\n`);
    }
  };
  /** The whole of it: said here where nobody has a window that says it shorter. */
  const tell = (line: string) => {
    keep(line);
    if (!window) say(line);
  };
  return { window, keep, tell, all };
}
async function approve(): Promise<number> {
  const told = telling();
  stopped = () => {
    told.window?.done();
    told.keep('Stopped.');
  };
  try {
    return await approveIn(told);
  } catch (error) {
    // Whoever follows the file learns from it how this ended.
    for (const line of (error as Error).message.split('\n')) told.keep(line);
    throw error;
  }
}
async function approveIn({ window, keep, tell, all }: ReturnType<typeof telling>): Promise<number> {
  const at = Date.now();
  /** What the short form says in its own words, and what it has no other words for. */
  const both = (line: string) => {
    tell(line);
    window?.show([{ text: '' }, { text: plain(line), style: 'yellow' }]);
  };
  const feed = await id();
  const mine = await hasKey(feed, 'approval', values.key);
  if (!mine)
    both(
      '! There is no approval key here, so this only shows what one would sign. --key says where it is.',
    );
  const source = await sourceOf(folder);
  const { open } = await folder.settings();
  if (mine && open && source && (await isMerged(folder, source.commit)) === false)
    throw new Wrong(
      `Commit ${source.commit} isn’t merged yet, and becomes another one when it is: nobody could make this approval again, and nothing would be published. Merge it, pull, and approve then.`,
    );
  const notWithdrawn = values['not-withdrawn'] ?? [];
  const prepared = await prepare(folder, { at, source, notWithdrawn });
  const { lines, changed, first, letting } = prepared.changes;
  if (source) tell(`Out of ${source.repository}, commit ${source.commit}.`);
  if (!lines.length) both('Nothing changed. Approving again renews it for six months.');
  else tell('What each package says of itself, and what you decided:');
  for (const line of lines) tell(line);
  const publishers = await whoseIn(folder, changed);
  for (const line of publishers) tell(line);
  const { name } = readRoot((await folder.roots()).at(-1) as Uint8Array);
  const number = prepared.composed.version;
  window?.show([
    {
      ...{ text: `${plain(name)}, approval ${number}`, style: 'bold' },
      ...(source && { after: `out of commit ${source.commit.slice(0, 12)}` }),
    },
    ...overview(prepared.changes, publishers),
    { text: '' },
  ]);
  const names = changed.map(({ id, revision }) => `${id} ${revision}`).join(', ');
  if (names && !values.unchecked) tell(`Validating ${names} …`);
  const { doubts, accepted } = await doubtsOf({
    ...{ folder, changed, first, letting, offered: await offered(), reports },
    web: values.unchecked ? null : createWeb(),
    openFiles: !values.unchecked && process.platform === 'darwin',
    ...{ now: new Date(), token: process.env.GITHUB_TOKEN },
    step: (step) => window?.working(stepOf(step, changed)),
  }).finally(() => window?.done());
  for (const { of, result } of accepted) tell(`  ${of.id} ${of.revision}: ${told(result)}`);
  if (doubts.length) {
    const mend = [
      'Mend it, or accept a warning in feed/decisions.json.',
      ...(values.unchecked ? [] : ['Where the web can’t be asked now, --unchecked leaves it out.']),
    ];
    const whole = ['Not approved:', ...doubts, ...mend];
    if (!window) throw new Wrong(whole.map(plain).join('\n'));
    for (const line of whole) keep(line);
    window.show([...refusal(doubts, changed), { text: '' }, ...mend.map((text) => ({ text }))]);
    window.ring();
    return WRONG;
  }
  if (names && !values.unchecked)
    window?.done({
      text: `✓ ${changed.length} checked, and nothing speaks against them.`,
      style: 'green',
    });
  window?.show(acceptedLines(accepted));
  if (names && values.unchecked)
    both(
      '! Nobody asked the web whether its links, files and licences are right, and nobody opened its files here: what a report says of them is believed.',
    );
  else if (names && process.platform !== 'darwin')
    both('! Its files can only be opened on a Mac: what a report says of them is believed.');
  if (!(await (window ? signs(window, counted(prepared.changes), all) : agreed('Approve this?')))) {
    both('Nothing was signed.');
    return RIGHT;
  }
  const approval = await sign(folder, prepared, [await signerOf(feed, 'approval', values.key)]);
  tell(`Approval ${number} is signed. “klang-feed publish” puts it out.`);
  const { packages } = policyOf(approval);
  window?.show([
    { text: '' },
    { text: `✓ Approval ${number} is signed.`, style: 'green' },
    {
      text: `It has ${many(Object.keys(packages).length, 'plugin')}. Nobody is offered it until it is published.`,
    },
  ]);
  return RIGHT;
}
/** The question under the short form. What is no answer is asked again: a slip is neither a yes nor a no. */
async function signs(window: Window, what: string, whole: readonly string[]): Promise<boolean> {
  const hint = `Your signature covers every value, ${many(whole.length, 'line')} in all: “details” shows them.`;
  window.show([{ text: '' }, { text: hint, style: 'dim' }]);
  window.ring();
  for (;;) {
    const said = (await ask(`Sign ${what || 'this'}? (yes, no or details) `)).trim();
    if (/^y(es)?$/i.test(said)) return true;
    if (/^no?$/i.test(said)) return false;
    if (!/^d(etails?)?$/i.test(said)) window.show([{ text: 'Type yes, no or details.' }]);
    else if (!readThrough(whole)) for (const line of whole) say(line);
  }
}

/** Whether it may install by itself. What is in its files is looked at here, and only whether it works is taken from others. */
async function fit(which: string): Promise<number> {
  const newest = (await folder.revisions()).filter((each) => each.id === which).at(-1);
  if (newest && process.platform === 'darwin') {
    const { failed } = await validate({
      ...{ folder, reports, only: [newest], offered: await offered(), open: true },
      ...{ web: createWeb(), now: new Date(), token: process.env.GITHUB_TOKEN },
    });
    for (const line of failed) say(line);
  }
  say(await letItself(folder, which, reports));
  return RIGHT;
}

const placeAt = (at: string) => (/^https?:/.test(at) ? httpsSource(at) : folderSource(resolve(at)));
/** Where the large files lie, for whoever reads them: a release goes by its name, too. */
const apartAt = () => {
  const { files } = values;
  if (!files) return null;
  return placeAt(isRelease(files) ? readAt(releaseNamed(files)) : files);
};
async function status(): Promise<number> {
  const at = needs(values.at, 'where it is published: --at <folder or https address>');
  const source = placeAt(at);
  const { identity } = values;
  const within = values.within === undefined ? undefined : Number(values.within);
  if (within !== undefined && !(within > 0))
    throw new Wrong('--within is how many hours ago it was published at most: 26, say.');
  let root: Uint8Array;
  if (identity === undefined) root = (await folder.roots())[0] as Uint8Array;
  else {
    const got = await source.get('metadata/1.root.json', { most: MOST, signal: QUIET() });
    if (typeof got === 'string') throw new Wrong(`There is no feed at ${at}.`);
    if (feedId(got.bytes) !== identity) throw new Wrong(`The feed at ${at} is another one.`);
    root = got.bytes;
  }
  const seen = await look({
    ...{ root, source, apart: apartAt(), now: Date.now(), whole: true, within },
    folder: identity === undefined ? folder : null,
  });
  say(`${seen.name}, approval ${seen.approval}: ${many(seen.offered.length, 'package')}`);
  for (const each of seen.offered) say(`  ${each}`);
  const { online, approval, root: last } = seen.until;
  const [day, half, year] = [online, approval, last].map((each) => each.slice(0, 10));
  say(`Published until ${day}, approved until ${half}, its root until ${year}.`);
  for (const each of seen.paused) say(`paused: ${each}`);
  for (const each of seen.withdrawn)
    say(
      `withdrawn: ${sentence(each)} Approve again: that makes it last for ever, and offers the revision before, if there is one.`,
    );
  for (const each of seen.forEver) say(`withdrawn for ever: ${each}`);
  for (const each of seen.unpublished) say(`waits to be published: ${each}`);
  for (const each of seen.waiting) say(`waits for an approval: ${each}`);
  for (const each of seen.soon) say(`soon: ${each}`);
  for (const each of seen.problems) say(`! ${each}`);
  return seen.problems.length ? WRONG : RIGHT;
}
const MOST = 512 * 1024;
const QUIET = () => AbortSignal.timeout(60_000);

const confirm = async (lines: readonly string[]): Promise<boolean> => {
  say('The root decides who signs what from now on. This one says:');
  for (const line of lines) say(line);
  return agreed('Sign this root?');
};
const rooted = ({ number, done }: Signing) =>
  say(done ? `Root ${number} counts now.` : `Root ${number} waits for more signatures.`);

async function run(): Promise<number> {
  switch (command) {
    case 'init':
      await init();
      return RIGHT;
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
      if (JSON.stringify(made.manifest).includes(TO_WRITE))
        say(`Write what says “${TO_WRITE}” in its manifest.json. Then:`);
      else say('Go through its manifest.json. Then:');
      const own = files.filter((_, index) => !urls[index]).map((path) => ` --file ${path}`);
      say(`  klang-feed add ${made.folder}${own.join('')}`);
      return RIGHT;
    }
    case 'page': {
      const id = needs(rest[0], 'which plugin: <publisher>/<plugin>');
      const tools = { host: await testHost(), web: createWeb() };
      if (values.controls) {
        for (const one of await controls(folder, { id, plugin: values.plugin }, tools))
          say(
            `#${one.id} ${one.name}: ${one.choices?.join(' | ') ?? `${one.least} … ${one.most}`} (${one.now})`,
          );
        return RIGHT;
      }
      if (values.window) {
        const { bytes, scale } = await pictureOf(folder, { id, plugin: values.plugin }, tools);
        await writeFile(resolve(values.window), bytes);
        say(
          `Its window, with ${scale === 1 ? 'one pixel' : `${scale} pixels`} to a point: ${values.window}`,
        );
        return RIGHT;
      }
      if (values.saves) {
        const format = (['VST3', 'AU', 'CLAP'] as const).find((each) =>
          values.saves?.endsWith(`.${each.toLowerCase()}.state`),
        );
        if (!format)
          throw new Wrong(
            'Name the file for its format: it ends in .vst3.state, .au.state or .clap.state.',
          );
        const bytes = await saves(folder, { id, plugin: values.plugin }, [format], tools);
        await writeFile(resolve(values.saves), bytes);
        say(`What its ${format} saves as it opens, ${bytes.length} bytes: ${values.saves}`);
        return RIGHT;
      }
      const { at, isNew, sounds } = await beginPage(folder, id);
      if (isNew) {
        say(
          `Written, from the page it has: ${join(at, 'page.json')}. Change it, and say this again.`,
        );
        if (sounds.length)
          say(
            `It has examples that nothing here says how to make. Write them into “sounds”, or they are gone: ${sounds.join(', ')}`,
          );
        return RIGHT;
      }
      const { draft, made, kept, failed, gone } = await buildPage(folder, id, {
        ...tools,
        records: !values['no-recording'],
      });
      for (const title of made) say(`Made: ${title}`);
      for (const title of kept) say(`As it was: ${title}`);
      for (const { title, why } of failed) say(`Not made: ${title}: ${why}`);
      for (const title of gone) say(`No more in it, as its source doesn’t have it: ${title}`);
      if (!draft) say('The feed has this page already.');
      else {
        say(`Look at it, and listen, in ${join(draft, 'media')}. Then:`);
        say(`  klang-feed add ${draft}`);
      }
      return failed.length ? WRONG : RIGHT;
    }
    case 'notes': {
      const path = resolve(needs(rest[0], 'which notes: a MIDI file, or a text'));
      const file = new Uint8Array(await readFile(path));
      const score =
        file[0] === 0x4d && file[1] === 0x54
          ? readMidi(file)
          : scoreOf(new TextDecoder().decode(file));
      if (values.to) await writeFile(resolve(values.to), writeMidi(score));
      else say(textOf(score).trimEnd());
      return RIGHT;
    }
    case 'add': {
      if (!rest.length) needs(undefined, 'which package');
      for (const from of rest) {
        const added = await add(folder, resolve(from), { files: values.file ?? [] });
        const how = {
          new: ', and new to it',
          next: '',
          replaced: ', in place of the one that was there',
        };
        say(`${added.id}, revision ${added.revision}, is in the feed’s folder${how[added.how]}.`);
      }
      return RIGHT;
    }
    case 'pages': {
      const written = await writePages(folder, rest);
      say(
        `Written: ${many(written, 'page')}${rest.length ? '' : ', and the list of them, publishers/README.md'}.`,
      );
      return RIGHT;
    }
    case 'newer': {
      const asking = { web: createWeb(), token: process.env.GITHUB_TOKEN };
      const [id] = rest;
      if (!id) {
        for (const each of await lookForNewer(folder, asking))
          if (each.tag) process.stdout.write(`${each.id} ${each.tag}\n`);
          else process.stderr.write(`${plain(`${each.id} could not be asked: ${each.why}`)}\n`);
        return RIGHT;
      }
      const to = resolve(needs(values.to, 'where to write what was found: --to <file>'));
      const now = new Date();
      const its = await measureNewer(folder, id, { ...asking, now, host: await testHost() });
      await writeFile(to, `${JSON.stringify(its, null, 2)}\n`);
      return RIGHT;
    }
    case 'take': {
      const [from, id] = [
        needs(rest[0], 'which file “newer” wrote'),
        needs(rest[1], 'which plugin'),
      ];
      const said: unknown = JSON.parse(await readFile(resolve(from), 'utf8'));
      const taken = await take(folder, said, id, new Date());
      if (values.to) {
        await writeFile(join(resolve(values.to), 'branch.txt'), `${taken.branch}\n`);
        await writeFile(join(resolve(values.to), 'title.txt'), `${taken.title}\n`);
        await writeFile(join(resolve(values.to), 'body.md'), taken.body);
      }
      say(`${taken.id}, revision ${taken.revision}, is in the feed’s folder: ${taken.title}.`);
      return RIGHT;
    }
    case 'gate': {
      const kept: Report[] = [];
      const found = cut(
        await gate(
          folder,
          {
            base: needs(values.base, 'where it began: --base <commit>'),
            head: needs(values.head, 'what is proposed: --head <commit>'),
            author: {
              name: needs(values.author, 'who proposes it, on GitHub: --author <name>'),
              id: Number(needs(values['author-id'], 'their number there: --author-id <number>')),
            },
          },
          {
            ...{ web: values.unchecked ? null : createWeb(), now: new Date() },
            ...{ token: process.env.GITHUB_TOKEN, open: values.open },
            host: values.try ? await testHost() : undefined,
            validators: await asked(),
            keep: (report) => void kept.push(report),
          },
        ),
      );
      if (values.to) await writeFile(resolve(values.to), `${JSON.stringify(found, null, 2)}\n`);
      if (values.report && kept[0])
        await writeFile(resolve(values.report), `${JSON.stringify(kept[0], null, 2)}\n`);
      else process.stdout.write(commentOf([found]));
      return passes([found]) ? RIGHT : WRONG;
    }
    case 'comment': {
      if (!rest.length) needs(undefined, 'which file “klang-feed gate --to” wrote');
      const all = await Promise.all(
        rest.map(async (path) => verdict.parse(JSON.parse(await readFile(resolve(path), 'utf8')))),
      );
      // One of something else speaks of what isn't proposed any more.
      if (new Set(all.map(({ id, proposes }) => `${id} ${proposes}`)).size > 1)
        throw new Wrong('These speak of different proposals.');
      process.stdout.write(commentOf(all));
      return passes(all) ? RIGHT : WRONG;
    }
    case 'check':
      return checked();
    case 'validate': {
      const {
        reports: all,
        held,
        failed,
      } = await validate({
        ...{ folder, reports, web: createWeb(), now: new Date(), offered: await offered() },
        ...{ ids: rest.length ? rest : undefined, token: process.env.GITHUB_TOKEN },
        open: values.open,
        host: values.try ? await testHost() : undefined,
        validators: await asked(),
        ...(values.news ? { tell: (lines) => lines.forEach(say) } : {}),
      });
      const [wrong, unsure] = [new Set<string>(), new Set<string>()];
      const lines = new Set([...(held.length ? [brake(held)] : []), ...failed]);
      const whose = new Map<string, string[]>();
      for (const { package: id, checks } of all) {
        if (checks.some(isWrong)) wrong.add(id);
        else if (checks.some((each) => each.outcome === 'not-run' && !each.accepted))
          unsure.add(id);
        for (const line of toldOf(checks.filter(({ outcome }) => outcome !== 'passes')))
          whose.set(line, [...(whose.get(line) ?? []), id]);
      }
      // What is so of many, as when GitHub answers no more, is said once.
      for (const [line, ids] of whose)
        lines.add(
          ids.length > 5 ? `${line}: ${ids.length} packages` : `${ids.join(', ')}: ${line}`,
        );
      if (!values.news) for (const each of lines) say(each);
      const ids = new Set(all.map((each) => each.package));
      say(
        `${many(ids.size, 'package')}: ${wrong.size} with something wrong, ${unsure.size} with something that couldn’t be asked. The reports are in ${reports.path}.`,
      );
      return wrong.size ? WRONG : unsure.size || failed.length ? UNSURE : RIGHT;
    }
    case 'tried':
      if (!rest.length) needs(undefined, 'which report “klang-feed gate --report” wrote');
      for (const line of await reports.take(
        folder,
        rest.map((path) => resolve(path)),
      ))
        say(line);
      return RIGHT;
    case 'fit':
      return fit(needs(rest[0], 'which plugin: <publisher>/<plugin>'));
    case 'pause':
    case 'resume':
    case 'withdraw':
      say(await decide(folder, command, rest, values));
      return RIGHT;
    case 'approve':
      return approve();
    case 'upload': {
      const at = releaseNamed(needs(values.files, 'where to: --files <owner>/<name>@<tag>'));
      const token = needs(
        process.env.GITHUB_TOKEN,
        'GITHUB_TOKEN, which may write to that release',
      );
      const put = await upload(folder, {
        ...{ to: releaseStore({ ...at, token }), web: createWeb() },
        tell: (name, bytes) => say(`${name}, ${Math.ceil(bytes / 1e6)} MB`),
      });
      say(put.length ? `${many(put.length, 'file')} put there.` : 'All of them are there already.');
      return RIGHT;
    }
    case 'publish': {
      const served = await servedFrom(resolve(needs(values.to, 'where: --to <folder>')));
      const token = process.env.GITHUB_TOKEN ?? null;
      const apart = values.files && releaseStore({ ...releaseNamed(values.files), token });
      const online = await signerOf(await id(), 'online', values.key);
      const out = await publishTo(folder, {
        ...{ ...served, online, reports, web: createWeb(), repair: values.repair },
        ...(apart ? { apart } : {}),
        history: values.history ? historyIn(served.path) : undefined,
        sure: (left) => {
          say(
            left
              ? `! What lies there is damaged. The last word on what is paused and withdrawn that is left is of ${left}: a later one may be lost.`
              : '! What lies there is damaged, and nothing is left of what it said is paused or withdrawn.',
          );
          return agreed('Does this folder say all that was paused and withdrawn since?');
        },
      });
      say(
        `Approval ${out.approval} is out, with ${many(out.offered, 'package')}, until ${out.expires.slice(0, 10)}.`,
      );
      for (const each of out.amiss) say(`! ${each}`);
      if (out.mended)
        say(
          `! ${many(out.mended, 'earlier word')} of ours ${out.mended === 1 ? 'was' : 'were'} changed or taken away there, and ${out.mended === 1 ? 'is' : 'are'} put back. Find out who may write there.`,
        );
      if (out.isPutBack)
        say(
          '! Another word than the last was in use there: somebody put it back, or the last publishing broke off. This goes on from the last. Find out how that came.',
        );
      for (const line of new Set(
        out.taken.paused.map(({ id, revision, reason }) => `${id} ${revision}: ${reason}`),
      ))
        say(`paused: ${line}`);
      for (const each of goneIn(out.taken.withdrawn))
        say(`withdrawn: ${sentence(each)} It lasts for ever once you approve.`);
      for (const line of new Set(
        out.ended.map(({ id, revision, reason }) => `${id} ${revision}: ${reason}`),
      ))
        say(`not paused any more: ${line}`);
      for (const [is, its] of Map.groupBy(out.doubted, ({ id, revision }) => `${id} ${revision}`)) {
        const times = [...new Set(its.map(({ since, reason }) => `${since} (${reason})`))]
          .sort()
          .reverse();
        const more = times.length > 3 ? ` and ${times.length - 3} more times` : '';
        say(
          `! ${is} was paused at ${times.slice(0, 3).join(', ')}${more} with the online key that was replaced, and what lay there last didn’t say so. If you or somebody of yours did that: “klang-feed pause” it anew.`,
        );
      }
      for (const line of await noPauses(folder)) say(`! ${line}`);
      const last = (await folder.approvals()).at(-1);
      for (const each of await waitingIn(folder, last ? policyOf(last).packages : {}))
        say(`waits for an approval: ${each}`);
      // Of one that is withdrawn nobody has to end a pause.
      const gone = new Set(out.taken.withdrawn.map(({ id, revision }) => `${id} ${revision}`));
      const carried = Map.groupBy(
        out.carried.filter(({ id, revision }) => !gone.has(`${id} ${revision}`)),
        ({ id, revision }) => `${id} ${revision}`,
      );
      for (const [is, its] of carried)
        say(
          `! ${is} stays paused, as somebody published${out.former ? ' with the online key that was replaced' : ''} (${[...new Set(its.map(({ reason }) => reason))].join('; ')}), and this folder doesn’t say so yet. Bring it up to date; or “klang-feed resume ${is}${[...new Set(its.map(({ since }) => ` --since ${since}`))].join('')}” ends it.`,
        );
      for (const { sha256, reason } of out.kept)
        say(
          `! ${sha256} stays withdrawn, as somebody published${out.former ? ' with the online key that was replaced' : ''} (${reason}), and this folder doesn’t say so yet. Bring it up to date, or “klang-feed withdraw” it here too; “klang-feed approve --not-withdrawn ${sha256}” ends it.`,
        );
      say('Publish again every day: what a Mac may install from is never older than a week.');
      return RIGHT;
    }
    case 'status':
      return status();
    case 'recover': {
      const from = placeAt(
        needs(values.from, 'where it is published: --from <folder or https address>'),
      );
      const apart = apartAt();
      const got = await recover(folder, apart ? filesApart(from, apart) : from);
      const what = [
        ...(got.roots ? [many(got.roots, 'root')] : []),
        ...got.approvals.map((each) => `approval ${each}`),
        ...got.packages,
      ];
      say(
        what.length ? `Brought back: ${what.join(', ')}.` : 'It lacked no approval and no package.',
      );
      for (const each of [...got.notes, ...(await wrongInOpen(folder))]) say(`! ${each}`);
      say('What was decided and not published is in no place but the copy that was lost.');
      return RIGHT;
    }
    case 'root': {
      if (rest[0] === 'sign') {
        rooted(await signRoot(folder, await signerOf(await id(), 'root', values.key), confirm));
        return RIGHT;
      }
      if (rest[0] === 'show') {
        say(`The feed’s identity: ${await id()}`);
        const roots = await folder.roots();
        say(`Root ${roots.length} counts now. It says:`);
        for (const line of rootChanges(null, roots.at(-1) as Uint8Array)) say(line);
        return RIGHT;
      }
      if (rest[0] !== 'next') needs(undefined, '“root next”, “root sign” or “root show”');
      const { new: role } = values;
      if (role !== undefined) {
        if (role !== 'root' && role !== 'approval' && role !== 'online')
          throw new Wrong('--new makes a key for “root”, “approval” or “online”.');
        if (values.root || values.approval || values.online || values.threshold)
          throw new Wrong(
            '--new makes one key and changes nothing else. Name others in a root of its own.',
          );
        const feed = await id();
        const signer = await signerOf(feed, 'root', values.key);
        const open = values['no-passphrase'] === true;
        const made = await newKey(folder, {
          ...{ feed, role, signer, at: Date.now(), open, confirm },
        });
        rooted(made);
        say(`The new ${role} key is ${made.key}.`);
        if (!made.done) say(`Once the root counts, put it in the place of ${keyFile(feed, role)}.`);
        else if (role === 'root')
          say(
            'It takes the place of the one that signed. Copy it where that one lay, on every disk.',
          );
        else if (role === 'online')
          say('A machine that publishes needs it too: in KLANG_FEED_ONLINE_KEY, from its secrets.');
        // What the approval signed stays good under another root key.
        if (role !== 'root')
          say(
            'Then approve, and publish, today: nothing can be published until you approved, and the feed ends within a week.',
          );
        return RIGHT;
      }
      const feed = await id();
      const { approval, online } = values;
      const { root: was } = readRoot((await folder.roots()).at(-1) as Uint8Array).keepers;
      const named = async (path?: string) => (path ? publicAt(resolve(path)) : undefined);
      const mine = await Promise.all((values.root ?? []).map((path) => publicAt(resolve(path))));
      const keys = mine.length ? mine : was.keys;
      const next = await nextRoot(folder, {
        root: { keys, threshold: thresholdOf(keys.length, was.threshold) },
        ...{ approval: await named(approval), online: await named(online) },
        ...{ signers: [await signerOf(feed, 'root', values.key)], at: Date.now(), confirm },
      });
      rooted(next);
      if (next.done) await found(feed, { approval, online }, next.number - 1);
      return RIGHT;
    }
    default:
      if (command === undefined) help();
      else needs(undefined, `what to do: there is no “${command}”`);
      return RIGHT;
  }
}

// Stopped half way it leaves nothing open and nothing behind.
for (const [signal, code] of [
  ['SIGINT', 130],
  ['SIGTERM', 143],
] as const)
  process.once(signal, () => {
    stopped();
    void leaveAll().finally(() => process.exit(code));
  });
try {
  if (values.version) say(TOOL.version);
  else if (values.help) command ? helpWith(command) : help();
  else process.exitCode = await run();
} catch (error) {
  // What a person can mend is said in a line. Anything else is this program's fault, and says where.
  const known = [Wrong, FeedProblem, NotWritten, PackageProblem, ContentsProblem].some(
    (kind) => error instanceof kind,
  );
  // A disk that says no is no fault of this program's either.
  const disk = typeof (error as NodeJS.ErrnoException).syscall === 'string';
  process.stderr.write(
    `${known || disk ? (error as Error).message.split('\n').map(plain).join('\n') : ((error as Error).stack ?? error)}\n`,
  );
  process.exitCode = WRONG;
}
