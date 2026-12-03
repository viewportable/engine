import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { CONFIG_SCHEMA_URL, viewportableConfigSchema } from '@viewportable/engine/config';

const schema = {
  $id: CONFIG_SCHEMA_URL,
  ...z.toJSONSchema(viewportableConfigSchema, { io: 'input' }),
};
await writeFile('dist/viewportable.config.v1.schema.json', JSON.stringify(schema, null, 2) + '\n');
for (const filename of ['config.mjs', 'config.d.mts']) {
  await writeFile('dist/' + filename, "export * from '@viewportable/engine/config';\n");
}
