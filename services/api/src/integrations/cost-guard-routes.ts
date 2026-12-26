import type { GuardFeature } from '../domain/cost-guard.js';

// 機能別停止スイッチを経路へ接続するときの分類。共通 runtime はこの表に従って判定を差し込む。
// - generation: 外部 AI の生成前にチャット系スイッチと利用枠を判定する（プランと場面は認証後にサーバーで決める）
// - callStart: 新規通話の開始前に call（職業別なら occupation も）と通話枠を判定する
// - stopOrSettle: 停止・終了・精算の経路。停止中でも拒否すると原価と通話が止まらないため判定しない
// - notSwitchGated: どの停止スイッチでも止めない経路。販売停止・問い合わせ固定拒否などの既存の固定拒否は
//   各経路の内部判定で維持し、ここでは緩和しない
export type GuardRouteClass =
  | { readonly kind: 'generation'; readonly features: readonly GuardFeature[] }
  | { readonly kind: 'callStart'; readonly features: readonly GuardFeature[] }
  | { readonly kind: 'stopOrSettle' }
  | { readonly kind: 'notSwitchGated' };

const notSwitchGated: GuardRouteClass = { kind: 'notSwitchGated' };
const fixedRoutes: Readonly<Record<string, GuardRouteClass>> = {
  'POST /v1/chat/responses': { kind: 'generation', features: ['chatFree', 'chatPaid', 'occupation'] },
  // フィードバック生成のスイッチ対応は設計書に未記載のため、チャット系で止める保守的な案（未確認）。
  'POST /v1/feedback/generate': { kind: 'generation', features: ['chatFree', 'chatPaid'] },
  'POST /v1/calls': { kind: 'callStart', features: ['call', 'occupation'] },
  'POST /v1/calls/sessions': { kind: 'callStart', features: ['call', 'occupation'] },
  'GET /v1/billing/catalog': notSwitchGated,
  'GET /v1/billing/entitlement': notSwitchGated,
  'POST /v1/billing/purchases': notSwitchGated,
  'POST /v1/billing/plan-change-intents': notSwitchGated,
  'POST /v1/billing/plan-change-intents/awaiting-store': notSwitchGated,
  'POST /v1/billing/notifications/apple': notSwitchGated,
  'POST /v1/billing/notifications/google': notSwitchGated,
  'OPTIONS /v1/public/contact': notSwitchGated,
  'POST /v1/public/contact': notSwitchGated,
  'POST /v1/privacy-request-codes': notSwitchGated,
  'POST /v1/privacy-request-confirmations': notSwitchGated,
  'POST /v1/device/challenges': notSwitchGated,
  'POST /v1/device/tokens': notSwitchGated,
  'POST /v1/ai-reports': notSwitchGated,
  'GET /health': notSwitchGated,
  'GET /v1/validation/call-access': notSwitchGated,
  'GET /v1/validation/chat-feedback-access': notSwitchGated,
};
const stopRoutes = [/^\/v1\/calls\/[^/]+\/end$/, /^\/v1\/calls\/[^/]+\/turns\/[^/]+\/cancel$/];
// 通話中の各ターンは外部 AI 生成を伴うため、開始後でも call 停止で新しいターンを拒否する。
const callTurnRoute = /^\/v1\/calls\/[^/]+\/turns$/;
const dailyFeedbackRoute = /^\/v1\/feedback\/daily\/(chat|call)$/;
// 職業別の場面一覧は設定の読み出しだけで外部 AI を呼ばないため止めない。
const occupationScenesRoute = /^\/v1\/occupations\/[^/]+\/scenes$/;

// 未分類の経路は undefined を返す。呼出側は新しい生成経路を未分類のまま公開しない。
export function classifyGuardRoute(method: string, path: string): GuardRouteClass | undefined {
  const fixed = fixedRoutes[`${method} ${path}`];
  if (fixed) return fixed;
  if (method === 'POST' && stopRoutes.some((pattern) => pattern.test(path))) return { kind: 'stopOrSettle' };
  if (method === 'POST' && callTurnRoute.test(path)) return { kind: 'generation', features: ['call', 'occupation'] };
  const daily = method === 'POST' ? dailyFeedbackRoute.exec(path) : null;
  if (daily) {
    return daily[1] === 'call'
      ? { kind: 'generation', features: ['call'] }
      : { kind: 'generation', features: ['chatFree', 'chatPaid'] };
  }
  if (method === 'GET' && occupationScenesRoute.test(path)) return notSwitchGated;
  return undefined;
}
