import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import type { Made } from '../src/made.ts';
import type { Result } from '../src/validate/report.ts';
import { acceptedLines, inWords, type Line, refusal, rows, Window } from '../src/window.ts';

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

test('a refusal says one thing once, and how many there are', () => {
  const doubt = (check: string, about: string) => `acme/gate 1: ${check} warns, ${about}: no`;
  const all = ['a', 'b', 'c'].map((about) => doubt('works.state', about));
  const many = ['a', 'b', 'c', 'd', 'e'].map((family) => doubt(`${family}.x`, 'it'));
  assert.deepStrictEqual(said(refusal([...all, 'feed.json names nobody'], [GATE])), [
    'Not signed: something speaks against it.',
    'Gate',
    'works.state warns, a: no (and 2 more like it)',
    'The feed itself',
    'feed.json names nobody',
  ]);
  assert.strictEqual(said(refusal(many, [GATE])).at(-1), 'and 1 other thing');
});

test('a reason that answers several checks is given once, for each plugin', () => {
  const accepted = { by: 'Ann', why: 'It is gone.', until: '2027-01-31' };
  const of = (one: Made, check: string) => ({ of: one, result: { check, accepted } as Result });
  const lines = acceptedLines([of(GATE, 'works.state'), of(GATE, 'works.delay'), of(ECHO, 'a.b')]);
  assert.deepStrictEqual(said(lines).slice(1), ['Gate', 'It is gone.', 'Echo', 'It is gone.']);
  assert.strictEqual(lines[2]?.after, 'by Ann, until 31 January 2027');
  assert.deepStrictEqual(acceptedLines([]), []);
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
