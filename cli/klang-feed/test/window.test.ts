import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify, stripVTControlCharacters } from 'node:util';
import type { Made } from '../src/made.ts';
import type { Result } from '../src/validate/report.ts';
import {
  acceptedLines,
  changedIn,
  counted,
  inWords,
  type Line,
  overview,
  refusal,
  rows,
  Window,
} from '../src/window.ts';

const made = (id: string, name: string) =>
  ({ id, revision: 1, manifest: { product: { name } } }) as unknown as Made;
const [GATE, ECHO] = [made('acme/gate', 'Gate'), made('acme/echo', 'Echo')];
const said = (lines: readonly Line[]) => lines.map(({ text }) => text).filter(Boolean);
function drawn(columns: number, draw: (window: Window) => void): string {
  let all = '';
  draw(
    new Window({
      columns,
      write: (text) => {
        all += text;
      },
    }),
  );
  return stripVTControlCharacters(all);
}

test('nothing that is marked goes unmentioned, also what nobody found words for', () => {
  const marked = { was: '"a"', is: '"b"', marked: true };
  assert.deepStrictEqual(
    inWords([
      { ...marked, what: 'licence.plugin', was: '"MIT"', is: '"GPL-3.0-only"' },
      { ...marked, what: 'licence.texts' },
      { ...marked, what: 'somebody.new' },
      { ...marked, what: 'install[1 ready-made].files[aa].url' },
      { ...marked, what: 'install[1 ready-made].files[aa].sha256' },
      { ...marked, what: 'product.tagline', marked: false },
    ]),
    ['another download', 'licence MIT → GPL-3.0-only', 'somebody.new', 'words on its page'],
  );
});

test('what a maker calls itself, or its folders, is taken for no word of ours', () => {
  const marked = { was: '"a"', is: '"b"', marked: true };
  const words = (what: string) => inWords([{ ...marked, what }])[0];
  assert.strictEqual(
    inWords([{ ...marked, what: 'product.maker', is: '"Acme, words on its page"' }])[0],
    'maker “a” → “Acme, words on its page”',
  );
  assert.strictEqual(words('install[1 source].options[X.permission]'), 'installs otherwise');
  assert.strictEqual(words('install[1 source].commit'), 'built from other source');
  assert.strictEqual(words('contents.data[X.signing].name'), 'other files of its own beside it');
});

test('an update whose version before is lost says so, and what one has to know of it', () => {
  const install = [{ signing: [{ level: 'none' }] }];
  const manifest = { install, licence: { mustAccept: true }, release: { askFirst: 'Sure?' } };
  const one = { ...GATE, manifest, served: new Map() } as unknown as Made;
  assert.deepStrictEqual(changedIn(one, null), [
    'the version before is gone from this folder, so nobody can say what changed',
    'not signed by a developer Apple knows',
    'people have to accept its licence',
    'asks something before it installs',
  ]);
});

test('two revisions of one plugin are one plugin, and a change nobody foresaw is shown as it is', () => {
  const of = (one: Made, isNew: boolean) => ({ one, before: null, isNew, isOffered: true });
  const packages = [of(GATE, true), of({ ...GATE, revision: 2 }, true), of(ECHO, false)];
  assert.strictEqual(counted({ packages }), '1 new plugin and 1 updated');
  const changes = { lines: ['  something else'], packages: [], others: [] };
  const rest = { changed: [], first: new Set<Made>(), letting: [] };
  assert.deepStrictEqual(said(overview({ ...changes, ...rest })), ['  something else']);
});

test('a refusal says one thing once, and leaves no other out', () => {
  const doubt = (check: string, about: string, found = 'no') =>
    `acme/gate 1: ${check} warns, ${about}: ${found}`;
  const all = ['a', 'b', 'c'].map((about) => doubt('works.state', about));
  const other = ['d', 'e', 'f', 'g', 'h'].map((found) => doubt('form.duplicate', 'x', found));
  assert.deepStrictEqual(
    said(refusal([...all, 'feed.json names a', 'feed.json lacks b'], [GATE])),
    [
      'Not signed: something speaks against it.',
      'Gate',
      'works.state warns, a: no (and 2 more like it)',
      'The feed itself',
      'feed.json names a',
      'feed.json lacks b',
    ],
  );
  assert.strictEqual(said(refusal(other, [GATE])).length, 2 + other.length);
});

test('a reason that answers several checks is given once, with what each found', () => {
  const accepted = { by: 'Ann', why: 'It is gone.', until: '2027-01-31' };
  const of = (one: Made, check: string, found: string) => ({
    ...{ of: one, result: { check, found, accepted } as Result },
  });
  const lines = acceptedLines([
    of(GATE, 'works.state', 'no file'),
    of(GATE, 'works.delay', 'no file'),
    of(GATE, 'signer.changed', 'another team'),
    of(ECHO, 'link.gone', '404'),
  ]);
  assert.deepStrictEqual(said(lines).slice(1), [
    ...['Gate', 'It is gone.', 'works.state, works.delay: no file', 'signer.changed: another team'],
    ...['Echo', 'It is gone.', 'link.gone: 404'],
  ]);
  assert.strictEqual(lines[2]?.after, 'by Ann, until 31 January 2027');
  assert.deepStrictEqual(acceptedLines([]), []);
});

test('whoever leaves the details early is back at the question, without all of them on the screen', async () => {
  const at = join(import.meta.dirname, '../src/window.ts');
  const read = `import { readThrough } from '${at}'; console.log('read: ' + readThrough(Array(5000).fill('x'.repeat(80))));`;
  const script = [
    'set timeout 20',
    `spawn {${process.execPath}} --conditions=source --input-type=module -e {${read}}`,
    'expect "goes back"; send "q"; expect eof',
  ].join('\n');
  const env = { ...process.env, TERM: 'xterm' };
  const { stdout } = await promisify(execFile)('/usr/bin/expect', ['-c', script], { env });
  assert.match(stdout, /read: true/);
});

test('it fits the window, however narrow, and what a maker wrote moves no cursor', () => {
  assert.deepStrictEqual(rows('aa bb cccccc', 4), ['aa', 'bb', 'cccc', 'cc']);
  const lines = [{ text: 'A plugin with a long name', in: 2, after: 'by somebody · acme/long' }];
  for (const columns of [40, 60, 200]) {
    const all = drawn(columns, (window) => window.show(lines)).split('\n');
    assert.ok(all.every((row) => row.length <= columns));
    assert.match(all.join(' '), /long name\s+by somebody · acme\/long/);
  }
  const evil = refusal(['acme/evil 1: \u001b[2J gone'], [made('acme/evil', 'E\u001b[2Jvil')]);
  assert.ok(said(evil).every((text) => !text.includes('\u001b')));
});
