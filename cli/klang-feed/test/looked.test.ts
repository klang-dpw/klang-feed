/** What somebody found that a plugin does, in a feed's folder: checked, signed, shown, and told before an update. */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { KlangPackage } from '@klang-feed/package';
import { ONE } from '../../../packages/package/test/examples.ts';
import { check } from '../src/check.ts';
import { pluginPage } from '../src/pages.ts';
import { Studio } from './studio.ts';

type Looked = NonNullable<KlangPackage['looked']>;
const WHAT = 'Sends usage reports to its maker until you turn that off.';
const looked = (tell: 'page' | 'before-installing'): Looked => [
  {
    ...{ by: 'reviewer', version: '1.1.0' },
    found: [
      {
        ...{ kind: 'sends.usage', tell, what: WHAT },
        details: { when: 'by-default', off: 'in-settings' },
      },
    ],
  },
];
const SAYS = 'Sends usage reports to its maker. You can turn this off in its settings.';

test('check refuses a plugin that sends usage by default and says so on its page alone', async () => {
  using studio = new Studio();
  await studio.begin();
  await studio.add('acme/gate', 1);
  const file = join(studio.folder.folderOf('acme/gate', 1), 'manifest.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8')) as KlangPackage;
  const says = async (looks: Looked, notes: readonly string[]) => {
    const product = { ...manifest.product, notes };
    writeFileSync(file, JSON.stringify({ ...manifest, product, looked: looks }));
    const { wrong } = await check(studio.folder, new Map());
    return wrong.map(({ line }) => line).join('\n');
  };
  assert.match(await says(looked('page'), [WHAT]), /sends\.usage .* told before installing/);
  assert.match(await says(looked('before-installing'), []), /not among the product’s notes/);
  assert.doesNotMatch(await says(looked('before-installing'), [WHAT]), /sends\.usage|notes/);
  // Whoever signs reads it, whatever kind it is.
  const lines = (await studio.approve()).join('\n');
  assert.match(lines, /looked\[reviewer\]\.found\[sends\.usage\]\.details\.off: "in-settings"/);
});

test('a plugin’s page says what is told first, once, and who looked', () => {
  const page = (over: Partial<KlangPackage>) =>
    pluginPage({
      manifest: { ...ONE, ...over },
      ...{ withdrawn: null, names: new Map(), publisher: null, repository: null },
    });
  const product = { ...ONE.product, notes: [WHAT, 'Best heard loud.'] };
  const sends = page({ product, looked: looked('before-installing') });
  assert.ok(sends.includes(`## Before it is installed\n\n- ${SAYS}\n`), sends);
  assert.ok(sends.includes('## Good to know\n\n- Best heard loud.\n'), sends);
  assert.match(sends, /Looked at for what it does \| A reviewer, version 1\.1\.0/);
  // Nobody looked: that is no mark against it, and isn't said.
  assert.doesNotMatch(page({}), /Looked at/);
  assert.match(page({}), /Oldest macOS \| 11\.0/);
});
