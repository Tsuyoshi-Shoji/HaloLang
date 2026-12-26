import {
  prepareContactMaintenanceRetry,
  runContactMaintenanceCycle,
  type ContactMaintenanceCheckpoint,
  type ContactMaintenanceCycleSummary,
} from './contact-maintenance-cycle.js';
import type { ContactNotificationPageResult } from './contact-notifier.js';
import type { ContactReminderPageResult } from './contact-reminders.js';

type Cursor = Record<string, unknown>;

// 単一プロセス内の一時状態であり、耐久保存やプロセス間排他の代替にはならない。
export class LocalContactMaintenanceRunner {
  private checkpoint?: ContactMaintenanceCheckpoint;
  private pendingReport?: ContactMaintenanceCycleSummary;
  private running = false;

  constructor(private readonly input: {
    readonly reminder: { schedulePage(cursor?: Cursor): Promise<ContactReminderPageResult> };
    readonly notifier: { sendPage(cursor?: Cursor): Promise<ContactNotificationPageResult> };
    readonly monitor: (summary: ContactMaintenanceCycleSummary) => Promise<void>;
    readonly maxPages: number;
  }) {}

  async run(): Promise<{ summary: ContactMaintenanceCycleSummary; monitorRecorded: boolean }> {
    if (this.running) throw new Error('問い合わせ処理は実行中です。');
    this.running = true;
    try {
      if (!this.pendingReport) {
        let checkpoint = this.checkpoint;
        if (checkpoint?.reminder.complete && checkpoint.notification.complete) {
          checkpoint = checkpoint.reminder.retryRequired || checkpoint.notification.retryRequired
            ? prepareContactMaintenanceRetry(checkpoint)
            : undefined;
        }
        const result = await runContactMaintenanceCycle({
          reminder: this.input.reminder,
          notifier: this.input.notifier,
          maxPages: this.input.maxPages,
          checkpoint,
          monitor: async () => {},
        });
        this.checkpoint = result.checkpoint;
        this.pendingReport = { ...result.summary };
      }

      const summary = { ...this.pendingReport };
      try {
        await this.input.monitor({ ...summary });
        this.pendingReport = undefined;
        return { summary, monitorRecorded: true };
      } catch {
        return { summary, monitorRecorded: false };
      }
    } finally {
      this.running = false;
    }
  }
}
