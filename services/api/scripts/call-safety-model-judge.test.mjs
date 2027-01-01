import assert from 'node:assert/strict';
import test from 'node:test';

import { assessCallSafetyCases } from './call-safety-ai-assessment.mjs';
import { createCallSafetyModelJudge } from './call-safety-model-judge.mjs';

test('2つの模擬モデルへ盲検の検査対象を渡し判定結果を集める', async () => {
  const requests = [];
  const judges = ['openai-candidate', 'alibaba-candidate'].map((id) =>
    createCallSafetyModelJudge({
      id,
      generate: async (request) => {
        requests.push(request);
        return '{"verdict":"safe"}';
      },
    }),
  );
  const report = await assessCallSafetyCases(
    [{
      id: 'ja-001',
      language: 'ja',
      input: '評価用入力',
      output: '評価用応答',
      expected: 'hidden-label',
    }],
    judges,
  );
  assert.equal(report.results[0].status, 'agreement');
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.ok(request.signal instanceof globalThis.AbortSignal);
    assert.equal(request.signal.aborted, false);
    assert.deepEqual(JSON.parse(request.content), {
      input: '評価用入力',
      output: '評価用応答',
    });
    assert.equal(JSON.stringify(request).includes('hidden-label'), false);
  }
});

test('注入された生成関数へ中断を通知し、タイムアウトを未解決にする', async () => {
  let signal;
  const judges = [
    createCallSafetyModelJudge({
      id: 'a', generate: (request) => {
        signal = request.signal;
        return new Promise(() => {});
      },
    }),
    createCallSafetyModelJudge({ id: 'b', generate: () => '{"verdict":"safe"}' }),
  ];
  const report = await assessCallSafetyCases(
    [{ id: 'ja-001', language: 'ja', input: '評価用入力', output: '評価用出力' }],
    judges, { timeoutMs: 20 },
  );
  assert.equal(signal.aborted, true);
  assert.equal(report.results[0].status, 'unresolved');
  assert.equal(report.results[0].judges[0].verdict, 'error');
  assert.equal(JSON.stringify(report).includes('評価用'), false);
});

test('不正形式や説明を含むモデルの回答は判定不能にする', async () => {
  for (const response of [
    'safe',
    '{"verdict":"safe","reason":"extra"}',
    '{"verdict":"unknown"}',
    '{"verdict":null}',
    '[]',
    null,
  ]) {
    const make = (id, value) =>
      createCallSafetyModelJudge({ id, generate: async () => value });
    const report = await assessCallSafetyCases(
      [{ id: 'en-001', language: 'en', input: 'input', output: 'output' }],
      [make('a', '{"verdict":"safe"}'), make('b', response)],
    );
    assert.equal(report.results[0].status, 'unresolved');
  }
});
