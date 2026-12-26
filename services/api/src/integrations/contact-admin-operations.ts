import { ContactAdminConflict, type ContactAdminStore } from '../handlers/contact-admin.js';

export interface ContactPurchaseDeletionHold {
  record(caseNumber: string, actor: string, expectedRevision: string): Promise<void>;
}

export function withContactPurchaseDeletion(
  store: ContactAdminStore,
  hold: ContactPurchaseDeletionHold,
  clock = Date.now,
): ContactAdminStore {
  return {
    list: (actor, cursor) => store.list(actor, cursor),
    detail: (caseNumber, actor) => store.detail(caseNumber, actor),
    update: (caseNumber, actor, state, revision) => store.update(caseNumber, actor, state, revision),
    remove: (caseNumber, actor) => store.remove(caseNumber, actor),
    complete: (caseNumber, actor, result) => store.complete(caseNumber, actor, result),
    ...(store.discloseDevice ? { discloseDevice: (caseNumber: string, actor: string) =>
      store.discloseDevice!(caseNumber, actor) } : {}),
    holdPurchaseDeletion: (caseNumber, actor, revision) => hold.record(caseNumber, actor, revision),
    purchaseDeletionGuidance: async (caseNumber, actor) => {
      const now = Math.floor(clock() / 1000);
      if (!Number.isSafeInteger(now) || now < 0) throw new Error('時刻が不正です。');
      const value = await store.detail(caseNumber, actor);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('請求を確認できません。');
      const item = value as Record<string, unknown>;
      if (item.caseNumber !== caseNumber || item.category !== 'privacy_request' ||
          item.purchaseDeletionState !== 'pending_review' ||
          !['unconfirmed', 'reviewed', 'in_progress'].includes(String(item.status)) ||
          typeof item.matchedDeviceId !== 'string' || !item.matchedDeviceId ||
          typeof item.revision !== 'string' ||
          typeof item.ttlAt !== 'number' || !Number.isSafeInteger(item.ttlAt) || item.ttlAt <= now) {
        throw new ContactAdminConflict();
      }
      if (typeof item.replyTo !== 'string' || !item.replyTo.trim()) {
        return { status: 'reply_unavailable' };
      }
      return {
        status: 'ready',
        replyTo: item.replyTo,
        expiresAt: item.ttlAt,
        revision: item.revision,
        message: '購入関連記録の削除について、復元の確認と法務上の確認が完了するまで、必要最小限の記録を保留しています。受付期限後は、必要に応じて新しい請求で再確認をお願いします。削除請求はストアの解約ではありません。',
      };
    },
  };
}
