import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

// Windows 標準の bsdtar で SAM が参照するファイルだけを梱包する。
const api = fileURLToPath(new URL('../', import.meta.url));
const template = join(api, 'template.yaml');
const handlers = [...readFileSync(template, 'utf8').matchAll(/^ +Handler: ([\w-]+)\.handler\s*$/gm)]
  .map(match => match[1] + '.js');
if (handlers.length !== 6 || !handlers.includes('lambda.js')) throw Error('SAMのハンドラー構成を再確認してください。');
const files = [...handlers, 'config/ai/occupation-config.yml', 'config/ai/persona-config.yml', 'package.json'].sort();
const output = resolve(api, 'build/validation');
mkdirSync(output, { recursive: true });
const zip = join(output, 'api.zip');
execFileSync('tar.exe', ['-a', '-cf', zip, ...files], { cwd: join(api, 'dist') });
const members = execFileSync('tar.exe', ['-tf', zip], { encoding: 'utf8' }).trim().split(/\r?\n/).sort();
if (JSON.stringify(files) !== JSON.stringify(members)) throw Error('梱包内容が一致しません。');
for (const file of [zip, template]) {
  console.log(file, createHash('sha256').update(readFileSync(file)).digest('hex'));
}

// 秘密値を取得せず、検証用プロファイルのアカウントと現在のバージョンだけを照合する。
const profile = process.argv[2];
if (profile) {
  const aws = (...args) => execFileSync('aws', args, { encoding: 'utf8' }).trim();
  const expected = aws('configure', 'get', 'sso_account_id', '--profile', 'halolang-validation');
  const query = (...args) => JSON.parse(aws(...args, '--profile', profile, '--region',
    'ap-northeast-1', '--output', 'json', '--no-cli-pager'));
  if (!/^\d{12}$/.test(expected) || query('sts', 'get-caller-identity', '--query', 'Account') !== expected) {
    throw Error('検証アカウントが一致しません。');
  }
  for (const name of ['device-token', 'idempotency-hmac', 'openai', 'play-integrity']) {
    const stages = query('secretsmanager', 'describe-secret', '--secret-id',
      'halolang/validation/' + name, '--query', 'VersionIdsToStages.*[]');
    const current = stages?.includes('AWSCURRENT');
    console.log(name, current ? 'AWSCURRENT' : '未登録');
    if (!current) process.exitCode = 1;
  }
}
