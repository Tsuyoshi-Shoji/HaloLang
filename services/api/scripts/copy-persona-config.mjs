import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const name of ['persona-config.yml', 'occupation-config.yml']) {
  const destination = resolve(apiDirectory, `dist/config/ai/${name}`);
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(resolve(apiDirectory, `config/ai/${name}`), destination);
}
writeFileSync(
  resolve(apiDirectory, 'dist/package.json'),
  JSON.stringify({ private: true, type: 'commonjs' }, null, 2),
);
