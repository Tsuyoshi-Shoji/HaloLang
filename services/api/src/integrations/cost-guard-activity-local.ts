import { guardInteger, guardUnavailable } from '../domain/cost-guard.js';

// 単一プロセス内の模擬専用。認証・署名・信頼時計・巻戻り検知の実装ではない。
export type LocalActivityPermit = Readonly<{
  actor: string;
  operationId: string;
  confirmedAtMs: number;
  issuedAtMs: number;
  expiresAtMs: number;
  epoch: string;
  expectedCounter: number;
  keyGeneration: string;
}>;

type Fence = { epoch: string; counter: number };
type Result = { fingerprint: string; expiresAtMs: number };
type Audit = { actor: string; confirmedAtMs: number; expiresAtMs: number };
const dayMs = 86_400_000;

export class LocalActivityFenceSimulation {
  private fence: Fence | undefined;
  private anchor: Fence | undefined;
  private keyGeneration: string | undefined;
  private lastConfirmedAtMs: number | undefined;
  private readonly operations = new Map<string, Result>();
  private audits: Audit[] = [];

  constructor(
    private readonly clock: () => number | undefined,
    epoch: string,
    keyGeneration: string,
  ) {
    if (!epoch || !keyGeneration) throw guardUnavailable();
    this.fence = { epoch, counter: 0 };
    this.anchor = { epoch, counter: 0 };
    this.keyGeneration = keyGeneration;
  }

  simulateFenceRestore(fence: Fence | undefined): void {
    this.fence = fence ? { ...fence } : undefined;
  }

  simulateKeyGeneration(generation: string | undefined): void {
    this.keyGeneration = generation;
  }

  snapshot() {
    return {
      fence: this.fence ? { ...this.fence } : undefined,
      lastConfirmedAtMs: this.lastConfirmedAtMs,
      operationCount: this.operations.size,
      auditCount: this.audits.length,
    };
  }

  simulateExpiryCleanup(): void {
    const now = this.clock();
    if (now === undefined) throw guardUnavailable();
    guardInteger(now);
    for (const [id, result] of this.operations) {
      if (result.expiresAtMs <= now) this.operations.delete(id);
    }
    this.audits = this.audits.filter((audit) => audit.expiresAtMs > now);
  }

  async confirm(
    input: { authenticatedActor: string; permit: LocalActivityPermit; verifiedForTest: boolean },
    beforeCommit?: () => Promise<void>,
  ): Promise<'recorded' | 'replayed'> {
    const permit = { ...input.permit };
    const { authenticatedActor, verifiedForTest } = input;
    this.check(authenticatedActor, permit, verifiedForTest);
    if (beforeCommit) await beforeCommit();
    const now = this.check(authenticatedActor, permit, verifiedForTest);
    const fence = this.fence;
    const anchor = this.anchor;
    if (!fence || !anchor || fence.epoch !== anchor.epoch || fence.counter !== anchor.counter) {
      throw guardUnavailable();
    }
    if (fence.epoch !== permit.epoch) throw guardUnavailable();
    const fingerprint = JSON.stringify(permit);
    const prior = this.operations.get(permit.operationId);
    if (prior && now < prior.expiresAtMs) {
      if (prior.fingerprint !== fingerprint) throw new Error('CONFIRM_AGAIN');
      return 'replayed';
    }
    if (fence.counter !== permit.expectedCounter ||
        (this.lastConfirmedAtMs !== undefined && permit.confirmedAtMs <= this.lastConfirmedAtMs)) {
      throw new Error('CONFIRM_AGAIN');
    }
    const next = guardInteger(fence.counter + 1);
    const operationExpiresAtMs = guardInteger(now + dayMs);
    const auditExpiresAtMs = guardInteger(now + 90 * dayMs);
    this.fence = { epoch: fence.epoch, counter: next };
    this.anchor = { epoch: fence.epoch, counter: next };
    this.lastConfirmedAtMs = permit.confirmedAtMs;
    this.operations.set(permit.operationId, { fingerprint, expiresAtMs: operationExpiresAtMs });
    this.audits.push({ actor: permit.actor, confirmedAtMs: permit.confirmedAtMs, expiresAtMs: auditExpiresAtMs });
    return 'recorded';
  }

  private check(actor: string, permit: LocalActivityPermit, verified: boolean): number {
    const now = this.clock();
    if (now === undefined) throw guardUnavailable();
    guardInteger(now);
    guardInteger(permit.confirmedAtMs);
    guardInteger(permit.issuedAtMs);
    guardInteger(permit.expiresAtMs);
    guardInteger(permit.expectedCounter);
    if (!verified || !actor || actor !== permit.actor || !permit.operationId ||
        !permit.epoch || !permit.keyGeneration || permit.keyGeneration !== this.keyGeneration ||
        permit.confirmedAtMs > permit.issuedAtMs || permit.issuedAtMs > now ||
        permit.expiresAtMs <= permit.issuedAtMs || now >= permit.expiresAtMs) throw guardUnavailable();
    return now;
  }
}
