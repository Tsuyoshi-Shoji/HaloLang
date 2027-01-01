import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import console from 'node:console';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const api = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const templatePath = resolve(api, 'settlement-candidate.yaml');
const template = readFileSync(templatePath, 'utf8');
const handlers = [...template.matchAll(/^ +Handler: ([\w-]+)\.handler\s*$/gm)]
  .map((match) => `${match[1]}.handler`);

if (handlers.length !== 2 ||
    !handlers.includes('qwen-settlement-scheduler.handler') ||
    !handlers.includes('qwen-settlement-consumer.handler')) {
  throw new Error('精算候補テンプレートのハンドラー構成が不正です。');
}

for (const handler of [
  'qwen-settlement-scheduler',
  'qwen-settlement-consumer',
]) {
  const path = resolve(api, 'build/settlement-candidate', `${handler}.js`);
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`精算候補のビルド出力がありません: ${handler}.js`);
  }
  const exported = require(path);
  if (typeof exported.handler !== 'function') {
    throw new Error(`精算候補のhandler exportがありません: ${handler}.js`);
  }
}

console.log('精算候補テンプレートと2ハンドラーの出力を確認しました。');
