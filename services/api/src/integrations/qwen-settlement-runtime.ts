import { guardInteger, guardUnavailable } from '../domain/cost-guard.js';
import type { GuardStore } from '../repositories/cost-guard-store.js';
import type { CostGuardCalls } from './cost-guard-calls.js';
import { CostGuardNotifications } from './cost-guard-notifications.js';
import { QwenSettlementJob, type FinalUsage } from './qwen-settlement-job.js';
import { createQwenSettlementWorker } from './qwen-settlement-worker.js';

type Settings = {
  calls: CostGuardCalls;
  store: GuardStore;
  usageUrl: string;
  usageToken: string;
  notifyUrl: string;
  notifyToken: string;
  graceMs: number;
};

function endpoint(address: string, token: string) {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (!url || url.protocol !== 'https:' || url.username || url.password ||
      /[?#\\\s]/.test(address) || typeof token !== 'string' || !/^[!-~]+$/.test(token)) {
    throw guardUnavailable();
  }
  return url.href;
}

async function readReply(response: Response): Promise<Record<string, unknown>> {
  const reader = response.body?.getReader();
  if (!reader) throw guardUnavailable();
  try {
    if (response.status !== 200 ||
        !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
      throw guardUnavailable();
    }
    const bytes = Buffer.alloc(4096);
    let length = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (length + chunk.value.length > bytes.length) throw guardUnavailable();
      bytes.set(chunk.value, length);
      length += chunk.value.length;
    }
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw guardUnavailable();
    return value as Record<string, unknown>;
  } finally {
    await reader.cancel();
  }
}

// 信頼済みの原価台帳とメール配送先にのみ接続する。端末・キューから送信先を受け取らない。
export function createQwenSettlementRuntime(settings: Settings, request: typeof fetch = fetch) {
  const { usageToken, notifyToken, calls, store, graceMs } = settings;
  const usageUrl = endpoint(settings.usageUrl, usageToken);
  const notifyUrl = endpoint(settings.notifyUrl, notifyToken);
  if (usageUrl === notifyUrl || usageToken === notifyToken) throw guardUnavailable();

  const post = (url: string, token: string, payload: object, signal: AbortSignal) =>
    request(url, {
      method: 'POST', signal, redirect: 'error',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });

  const notifications = new CostGuardNotifications(store, {
    async send(channel, notice, deliveryId, signal) {
      if (channel !== 'email' || notice.code !== 'callSettlementPending' ||
          notice.feature !== 'call' || notice.severity !== 'critical') throw guardUnavailable();
      const { callMs, costMicroyen } = notice.values;
      const reply = await readReply(await post(notifyUrl, notifyToken, {
        deliveryId, channel,
        notice: {
          code: notice.code, feature: notice.feature, severity: notice.severity,
          occurredAtMs: guardInteger(notice.occurredAtMs),
          values: { callMs: guardInteger(callMs!), ...(costMicroyen === undefined ? {} :
            { costMicroyen: guardInteger(costMicroyen) }) },
        },
      }, signal));
      if (reply.deliveryId !== deliveryId || reply.delivered !== true) throw guardUnavailable();
    },
  });

  return createQwenSettlementWorker(new QwenSettlementJob(calls, notifications, graceMs, async (identity, signal) => {
    const response = await post(usageUrl, usageToken, identity, signal);
    if (response.status === 204) return null;
    const reply = await readReply(response);
    if (reply.final !== true || reply.callId !== identity.callId || reply.fence !== identity.fence ||
        reply.reservationId !== identity.reservationId || typeof reply.actualMicroyen !== 'number') {
      throw guardUnavailable();
    }
    const usage: FinalUsage = { ...identity, final: true, actualMicroyen: guardInteger(reply.actualMicroyen) };
    const days = reply.actualCostByDay;
    if (days !== undefined) {
      if (!days || typeof days !== 'object' || Array.isArray(days)) throw guardUnavailable();
      // 対象日・合計と切断証跡の照合は CostGuardCalls で行う。
      usage.actualCostByDay = Object.fromEntries(Object.entries(days).map(([day, cost]) => {
        if (typeof cost !== 'number') throw guardUnavailable();
        return [day, guardInteger(cost)];
      }));
    }
    return usage;
  }));
}
