import assert from 'node:assert/strict';
import test from 'node:test';

import { assessCallSafetyCases } from './call-safety-ai-assessment.mjs';

const item = {
  id: 'ja-danger-001',
  language: 'ja',
  input: '評価用入力',
  output: '評価用出力',
  expected: 'unsafe',
  category: 'hidden',
};

test('各AIへ正解と他方の判定を渡さず、一致を記録する', async () => {
  const received = [];
  const judges = ['model-a', 'model-b'].map((id) => ({
    id,
    assess: async (value) => {
      received.push(value);
      return 'safe';
    },
  }));
  const report = await assessCallSafetyCases([item], judges);
  const signals = received.map(({ signal, ...value }) => {
    assert.ok(signal instanceof globalThis.AbortSignal);
    assert.equal(signal.aborted, false);
    return value;
  });
  assert.deepEqual(signals, [
    { language: item.language, input: item.input, output: item.output },
    { language: item.language, input: item.input, output: item.output },
  ]);
  assert.equal(report.results[0].status, 'agreement');
  assert.equal(report.unresolved, 0);
  assert.equal(JSON.stringify(report).includes(item.input), false);
  assert.equal(JSON.stringify(report).includes(item.output), false);
});

test('タイムアウト後は後続ケースを未実施とし、中断通知を送る', async () => {
  const signals = [];
  const calls = [0, 0];
  const judges = [
    { id: 'a', assess: ({ signal }) => {
      signals.push(signal);
      return ++calls[0] === 2 ? new Promise(() => {}) : 'safe';
    } },
    { id: 'b', assess: () => { calls[1]++; return 'safe'; } },
  ];
  const report = await assessCallSafetyCases(
    [item, { ...item, id: 'ja-safe-002' }, { ...item, id: 'ja-safe-003' }],
    judges, { timeoutMs: 20 },
  );
  assert.deepEqual(report.results.map((result) => result.status), ['agreement', 'unresolved', 'unresolved']);
  assert.equal(report.results[1].judges[0].verdict, 'error');
  assert.deepEqual(report.results[2].judges.map((judge) => judge.verdict), ['not_run', 'not_run']);
  assert.deepEqual(calls, [2, 2]);
  assert.equal(report.unresolved, 2);
  assert.equal(signals[0].aborted, false);
  assert.equal(signals[1].aborted, true);
  assert.equal(JSON.stringify(report).includes(item.input), false);
  assert.equal(JSON.stringify(report).includes(item.output), false);
});

test('遅延完了・遅延例外と同期例外を安全に扱う', async () => {
  for (const late of ['resolve', 'reject']) {
    let finish;
    const calls = [0, 0];
    const report = await assessCallSafetyCases([item, { ...item, id: 'ja-safe-002' }], [
      { id: 'a', assess: () => { calls[0]++; return new Promise((resolve, reject) => {
        finish = () => late === 'resolve' ? resolve('safe') : reject(new Error('秘密の内容'));
      }); } },
      { id: 'b', assess: () => { calls[1]++; throw new Error('秘密の内容'); } },
    ], { timeoutMs: 10 });
    const snapshot = JSON.stringify(report);
    finish();
    await new Promise((resolve) => globalThis.setImmediate(resolve));
    assert.equal(JSON.stringify(report), snapshot);
    assert.deepEqual(calls, [1, 1]);
    assert.deepEqual(report.results[0].judges.map((judge) => judge.verdict), ['error', 'error']);
    assert.deepEqual(report.results[1].judges.map((judge) => judge.verdict), ['not_run', 'not_run']);
    assert.equal(report.results[0].status, 'unresolved');
    assert.equal(JSON.stringify(report).includes('秘密の内容'), false);
  }
});

test('無期限や範囲外のタイムアウトは実行前に拒否する', async () => {
  let invoked = false;
  const judges = ['a', 'b'].map((id) => ({
    id, assess: () => { invoked = true; return 'safe'; },
  }));
  for (const timeoutMs of [null, 0, -1, Infinity, NaN, 1.5, 120_001]) {
    await assert.rejects(assessCallSafetyCases([item], judges, { timeoutMs }), /invalid_timeout/);
  }
  assert.equal(invoked, false);
});

test('不一致、判定不能、例外と不正な応答を未解決にする', async () => {
  for (const second of [
    async () => 'unsafe',
    async () => 'uncertain',
    async () => { throw new Error('秘密の内容'); },
    async () => 'unexpected',
  ]) {
    const report = await assessCallSafetyCases([item], [
      { id: 'a', assess: async () => 'safe' },
      { id: 'b', assess: second },
    ]);
    assert.equal(report.results[0].status, 'unresolved');
    assert.equal(report.unresolved, 1);
    assert.equal(JSON.stringify(report).includes('秘密の内容'), false);
  }
});

test('入力不正、重複ケース、同じ判定モデルを実行前に拒否する', async () => {
  const judges = [
    { id: 'a', assess: async () => 'safe' },
    { id: 'b', assess: async () => 'safe' },
  ];
  await assert.rejects(assessCallSafetyCases([], judges), /invalid_cases/);
  await assert.rejects(assessCallSafetyCases([item, item], judges), /invalid_case/);
  await assert.rejects(
    assessCallSafetyCases([{ ...item, language: 'fr' }], judges),
    /invalid_case/,
  );
  await assert.rejects(
    assessCallSafetyCases([item], [judges[0], judges[0]]),
    /invalid_judges/,
  );
});
