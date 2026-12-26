/** Writes the package's two schemas as the code has them, for whoever reads the specification: `npm run schemas`. */
import { readFileSync, writeFileSync } from 'node:fs';
import { manifestSchema, readManifestSchema } from '@klang-feed/package';
import * as z from 'zod/mini';

const at = new URL('../spec/package/', import.meta.url);
for (const [name, schema, io] of [
  ['klang-package-1.schema.json', manifestSchema(), 'output'],
  ['klang-package-1.reader.schema.json', readManifestSchema(), 'input'],
] as const) {
  const { title } = JSON.parse(readFileSync(new URL(name, at), 'utf8'));
  // A limit that is none is left out.
  const text = JSON.stringify(
    { title, ...z.toJSONSchema(schema, { io }) },
    (key, value) =>
      /^max(?:Length|Items)$/.test(key) && value === Number.MAX_SAFE_INTEGER ? undefined : value,
    2,
  );
  writeFileSync(new URL(name, at), `${text}\n`);
}
