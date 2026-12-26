import { ContactAdminConflict, type ContactAdminStore } from '../handlers/contact-admin.js';
import type { ContactGuidanceClaim } from './contact-guidance-attempt.js';

export type ContactGuidanceDeliveryResult = 'not_sent' | 'conflict' | 'send_unknown' | 'send_accepted' | 'record_failed';

export async function deliverContactGuidance(input: {
  readonly store: ContactAdminStore;
  readonly caseNumber: string;
  readonly actor: string;
  readonly attempts: {
    claim(caseNumber: string, actor: string, revision: string, expiresAt: number): Promise<ContactGuidanceClaim>;
    finish(
      caseNumber: string, actor: string, token: string, state: 'send_accepted' | 'send_unknown' | 'not_sent',
    ): Promise<void>;
  };
  readonly sender: { send(input: { caseNumber: string; replyTo: string; message: string }): Promise<void> };
  readonly monitor: (result: ContactGuidanceDeliveryResult) => Promise<void>;
  readonly clock?: () => number;
}): Promise<ContactGuidanceDeliveryResult> {
  let result: ContactGuidanceDeliveryResult = 'not_sent';
  try {
    if (!input.store.purchaseDeletionGuidance) throw new Error('案内が未接続です。');
    const guidance: unknown = await input.store.purchaseDeletionGuidance(input.caseNumber, input.actor);
    if (!guidance || typeof guidance !== 'object' || Array.isArray(guidance)) {
      throw new Error('案内情報が不正です。');
    }
    const item = guidance as Record<string, unknown>;
    const now = Math.floor((input.clock ?? Date.now)() / 1000);
    if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
    if (item.status === 'ready') {
      if (typeof item.replyTo !== 'string' || !item.replyTo.trim() ||
          typeof item.message !== 'string' || !item.message.trim() ||
          typeof item.expiresAt !== 'number' || !Number.isSafeInteger(item.expiresAt) ||
          typeof item.revision !== 'string' || !item.revision) {
        throw new Error('案内情報が不正です。');
      }
      if (now < item.expiresAt) {
        const claim = await input.attempts.claim(input.caseNumber, input.actor, item.revision, item.expiresAt);
        if (claim.kind === 'claimed') {
          let state: 'send_accepted' | 'send_unknown' | 'not_sent' = 'not_sent';
          const beforeSend = Math.floor((input.clock ?? Date.now)() / 1000);
          if (Number.isSafeInteger(beforeSend) && beforeSend >= now && beforeSend < item.expiresAt) {
            try {
              await input.sender.send({ caseNumber: input.caseNumber, replyTo: item.replyTo, message: item.message });
              state = 'send_accepted';
            } catch {
              state = 'send_unknown';
            }
          }
          try {
            await input.attempts.finish(input.caseNumber, input.actor, claim.token, state);
            result = state;
          } catch {
            result = 'record_failed';
          }
        } else result = claim.kind;
      }
    } else if (item.status !== 'reply_unavailable') {
      throw new Error('案内情報が不正です。');
    }
  } catch (error) {
    result = error instanceof ContactAdminConflict ? 'conflict' : 'record_failed';
  }
  try {
    await input.monitor(result);
  } catch {
    throw new Error('案内の監視を記録できませんでした。');
  }
  return result;
}
