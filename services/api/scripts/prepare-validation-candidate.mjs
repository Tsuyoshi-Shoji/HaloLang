import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import process from 'node:process';

// ローカルでの差分レビュー専用。AWSへのアップロードや変更セットの実行は行わない。
const api = resolve(dirname(fileURLToPath(import.meta.url)), '..');
execFileSync(process.execPath, [resolve(api, 'scripts/check-validation-deployment.mjs')], { stdio: 'inherit' });
const dir = resolve(api, 'build/validation');
const digest = data => createHash('sha256').update(data).digest('hex');
const archive = digest(readFileSync(resolve(dir, 'api.zip')));
const source = readFileSync(resolve(api, 'template.yaml'), 'utf8');
const prefix = 'candidate/' + archive;
const bucket = process.argv[2];
if (!bucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket)) {
  throw Error('検証用認証スタックのDeploymentBucketを指定してください。');
}
let count = 0;
const template = source.replace(/^ +CodeUri: dist(?=\r?$)/gm, () => {
  count++;
  return `      CodeUri: s3://${bucket}/${prefix}/api.zip`;
});
if (count !== 6) throw Error('SAMの配備先を再確認してください。');
const hash = digest(template);
writeFileSync(resolve(dir, 'candidate.yaml'), template);
writeFileSync(resolve(dir, 'review.json'), JSON.stringify({
  region: 'ap-northeast-1', stack: 'halolang-validation-api', type: 'CREATE',
  changeSet: 'candidate-' + archive.slice(0, 12) + '-' + hash.slice(0, 12),
  artifacts: [{ key: prefix + '/api.zip', sha256: archive },
    { key: prefix + '/' + hash + '.yaml', sha256: hash }],
  parameters: {
    GooglePlayPackageName: 'app.halolang.mobile',
    EnableClosedTestFreePlan: 'false', EnableClosedTestCallRoutes: 'false',
    EnableSalesAdmin: 'false', EnableContactApi: 'false',
    StoreBillingSecretArn: '', ValidationUnlimitedChatSubject: '',
    CalibratedFreeChatCost: 'disabled', CalibratedCallCost: 'disabled',
  },
  requiredBeforeSubmission: ['DeviceTokenSecretArn', 'IdempotencySecretArn',
    'OpenAiSecretArn', 'PlayIntegritySecretArn', 'PlayIntegrityCertDigests'],
  executable: false,
}, null, 2));
