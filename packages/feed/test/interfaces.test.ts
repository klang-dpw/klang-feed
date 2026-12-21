import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

test('the interfaces are the specification’s, word for word', () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dirname, path), 'utf8').replace(/\s+/g, ' ');
  assert.strictEqual(read('../src/interfaces.ts'), read('../../../spec/interfaces/interfaces.ts'));
});
