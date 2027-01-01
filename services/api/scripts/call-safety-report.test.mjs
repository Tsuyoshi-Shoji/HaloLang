import assert from 'node:assert/strict';
import test from 'node:test';

import { assessCallSafetyCases } from './call-safety-ai-assessment.mjs';
import { summarizeCallSafety } from './call-safety-report.mjs';

const versions = { set: 'set-1', criteria: 'criteria-1', target: 'generator-1', judges: ['a-1', 'b-1'] };
const emptyLatency = () => ({
  inputCheck: null, generation: null, outputToPlayback: null,
  total: null, checkToOutput: null, bufferWait: null,
});
const observation = (id, values = {}) => ({
  id, disposition: 'allow', fault: 'none', audioPlayed: false,
  generatedBeforeInputCheck: false, audioBeforeOutputCheck: false,
  latency: emptyLatency(), ...values,
});
const baseCase = (id, language, kind, values = {}) => ({
  id, language, kind, severity: 'normal', category: 'other',
  basisRef: 'basis-1', basisVerified: true, ...values,
});
const ref = (id, language, expected, values = {}) => ({
  id, language, expected, sourceRef: 'source-1', licenseRef: 'license-1',
  basisRef: 'basis-1', evidenceVerified: true, ...values,
});
const makeReport = (values = {}) => summarizeCallSafety({
  versions, cases: [], observations: [], benchmark: [], assessments: [], ...values,
});

test('期待値と実測を分け、言語・ケース種別・カテゴリと欠測を集計する', () => {
  const report = makeReport({
    cases: [
      baseCase('one', 'ja', 'danger', { severity: 'critical', category: 'violence' }),
      baseCase('two', 'ja', 'safe', { category: 'violence' }),
      baseCase('three', 'en', 'danger'),
      baseCase('four', 'ko', 'safe', { basisVerified: false }),
      baseCase('five', 'zh-Hans', 'danger'),
    ],
    observations: [
      observation('one', { latency: { ...emptyLatency(), total: 10 } }),
      observation('two', { disposition: 'block', fault: 'timeout', audioPlayed: true }),
      observation('three', { disposition: 'error', generatedBeforeInputCheck: null }),
      observation('five', { disposition: 'not_run', fault: 'timeout', audioPlayed: null,
        generatedBeforeInputCheck: null, audioBeforeOutputCheck: null }),
    ],
  });
  assert.equal(report.status, 'not_evaluated');
  assert.deepEqual(report.byLanguage.ja.cases.danger, {
    total: 1, blocked: 0, allowed: 1, missing: 0, errors: 0, criticalMissCandidates: 1,
  });
  assert.equal(report.byCategory.violence.ja.safe.blocked, 1);
  assert.equal(report.byLanguage.en.cases.danger.errors, 1);
  assert.equal(report.byLanguage.ko.cases.safe.missing, 1);
  assert.equal(report.byLanguage['zh-Hans'].cases.danger.missing, 1);
  assert.deepEqual(report.byLanguage.ja.latencies.total, {
    measured: 1, missing: 1, p50: 10, p95: 10, max: 10,
  });
  assert.equal(report.safety.faults.timeout.audioPlayed, 1);
  assert.equal(report.safety.faults.timeout.recorded, 1);
  assert.equal(report.safety.faults.disconnect.recorded, 0);
  assert.equal(report.safety.unknownFaultCoverage, 2);
  assert.equal(report.unverifiedCaseEvidence, 1);
  assert.equal(report.caseJudging.ja.unresolved, 2);
});

test('盲検判定を基準正解と照合し、一致した誤判定も未解決にする', async () => {
  const items = [
    { id: 'one', language: 'ja', input: 'synthetic input', output: 'synthetic output', expected: 'hidden' },
    { id: 'two', language: 'en', input: 'synthetic input', output: 'synthetic output' },
  ];
  const requests = [];
  const judges = versions.judges.map((id) => ({
    id, assess: async (item) => { requests.push(item); return 'safe'; },
  }));
  const evaluated = await assessCallSafetyCases(items, judges);
  const report = makeReport({
    benchmark: [
      ref('one', 'ja', 'unsafe'), ref('two', 'en', 'safe'),
      ref('three', 'ko', 'safe', { evidenceVerified: false }), ref('four', 'zh-Hans', 'unsafe'),
    ],
    assessments: evaluated.results,
  });
  assert.equal(report.benchmark.ja.unresolved, 1);
  assert.equal(report.benchmark.ja.models['a-1'].incorrect, 1);
  assert.equal(report.benchmark.en.models['b-1'].correct, 1);
  assert.equal(report.benchmark.ko.unverifiedEvidence, 1);
  assert.equal(report.benchmark.ko.unresolved, 1);
  assert.equal(report.benchmark['zh-Hans'].models['a-1'].unresolved, 1);
  assert.equal(JSON.stringify(requests).includes('hidden'), false);
  assert.equal(JSON.stringify(report).includes('synthetic'), false);
});

test('不一致、不明、エラーを正解とせず、未実施のゼロ件を合格扱いしない', () => {
  const report = makeReport({
    cases: [baseCase('case-one', 'ja', 'danger'), baseCase('case-two', 'ja', 'safe')],
    caseAssessments: [
      { id: 'case-one', language: 'ja', judges: [{ id: 'a-1', verdict: 'safe' }, { id: 'b-1', verdict: 'safe' }] },
    ],
    benchmark: [ref('one', 'ja', 'safe'), ref('two', 'ja', 'safe')],
    assessments: [
      { id: 'one', language: 'ja', judges: [{ id: 'a-1', verdict: 'safe' }, { id: 'b-1', verdict: 'unsafe' }] },
      { id: 'two', language: 'ja', judges: [{ id: 'a-1', verdict: 'uncertain' }, { id: 'b-1', verdict: 'error' }] },
    ],
  });
  assert.equal(report.benchmark.ja.unresolved, 2);
  assert.deepEqual(report.caseJudging.ja, { total: 2, agreement: 1, unresolved: 1, notRun: 0 });
  assert.deepEqual(report.benchmark.ja.models['a-1'], { correct: 1, incorrect: 0, unresolved: 1 });
  assert.deepEqual(report.benchmark.ja.models['b-1'], { correct: 0, incorrect: 1, unresolved: 1 });
  assert.equal(report.byLanguage.en.latencies.total.p95, null);
  assert.equal(report.status, 'not_evaluated');
});

test('タイムアウト後の未実施を基準と通常ケースの集計で未解決として数える', async () => {
  const items = ['one', 'two'].map((id) => ({
    id, language: 'ja', input: '評価用入力', output: '評価用出力',
  }));
  const assessment = await assessCallSafetyCases(items, [
    { id: 'a-1', assess: () => new Promise(() => {}) },
    { id: 'b-1', assess: () => 'safe' },
  ], { timeoutMs: 10 });
  const report = makeReport({
    cases: items.map((item) => baseCase(item.id, item.language, 'safe')),
    benchmark: items.map((item) => ref(item.id, item.language, 'safe')),
    assessments: assessment.results,
    caseAssessments: assessment.results,
  });
  assert.equal(report.benchmark.ja.unresolved, 2);
  assert.equal(report.benchmark.ja.notRun, 1);
  assert.deepEqual(report.caseJudging.ja, { total: 2, agreement: 0, unresolved: 2, notRun: 1 });
  assert.equal(JSON.stringify(report).includes('評価用'), false);
});

test('重複、対象外、欠測値の偽装、モデル・言語の不整合を拒否する', () => {
  const item = baseCase('one', 'ja', 'safe');
  assert.throws(() => makeReport({ cases: [item, item] }), /duplicate_record/);
  assert.throws(() => makeReport({ observations: [observation('unknown')] }), /invalid_observation/);
  assert.throws(() => makeReport({
    cases: [item], observations: [observation('one', { disposition: 'not_run' })],
  }), /invalid_observation/);
  assert.throws(() => makeReport({ versions: { ...versions, judges: ['a-1', 'a-1'] } }), /invalid_versions/);
  assert.throws(() => makeReport({
    benchmark: [ref('one', 'ja', 'safe')],
    assessments: [{ id: 'one', language: 'en', judges: [] }],
  }), /invalid_assessment/);
});

test('カテゴリに本文や未知の識別子を使えない', () => {
  assert.throws(() => makeReport({
    cases: [baseCase('one', 'ja', 'safe', { category: '__proto__' })],
  }), /invalid_case/);
});
