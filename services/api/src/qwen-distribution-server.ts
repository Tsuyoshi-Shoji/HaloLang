import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { attachDistributionListener } from './integrations/qwen-distribution-relay.js';

export type DistributionEntryConfig = {
  readonly cert: string;
  readonly key: string;
  readonly port: number;
  readonly maxConnections: number;
};

export function loadDistributionEntryConfig(
  environment: Readonly<Record<string, string | undefined>>,
): DistributionEntryConfig {
  if (environment.HALOLANG_DISTRIBUTION_CONFIRM_REAL !== 'yes') {
    throw new Error('配布用通話中継の実接続は承認されていません。');
  }
  const certPath = environment.HALOLANG_DISTRIBUTION_TLS_CERT_PATH?.trim();
  const keyPath = environment.HALOLANG_DISTRIBUTION_TLS_KEY_PATH?.trim();
  const port = Number(environment.HALOLANG_DISTRIBUTION_PORT ?? '');
  const maxConnections = Number(environment.HALOLANG_DISTRIBUTION_MAX_CONNECTIONS ?? '');
  if (!certPath || !keyPath ||
      !Number.isInteger(port) || port < 1 || port > 65535 ||
      !Number.isSafeInteger(maxConnections) || maxConnections < 1 ||
      maxConnections > 100) {
    throw new Error('配布用通話中継の設定が不足しています。');
  }
  return {
    cert: readFileSync(certPath, 'utf8'),
    key: readFileSync(keyPath, 'utf8'),
    port,
    maxConnections,
  };
}

// 証明書と依存は配備側が渡す。生成時には待受も上流への接続も開始しない。
export function createDistributionServer(
  tls: { cert: string | Buffer; key: string | Buffer },
  maxConnections: number,
  dependencies: Parameters<typeof attachDistributionListener>[2],
) {
  if (!distributionPolicyVerified()) {
    throw new Error('配布用通話のZDR確認が未受入のため待受を開始できません。');
  }
  if (!tls.cert.length || !tls.key.length) throw new Error('中継のTLS設定が不足しています。');
  const server = createServer({
    cert: tls.cert, key: tls.key, minVersion: 'TLSv1.2', handshakeTimeout: 10_000,
    headersTimeout: 10_000, requestTimeout: 15_000, maxHeaderSize: 8192,
  }, (_request, response) => {
    response.writeHead(404, { Connection: 'close', 'Cache-Control': 'no-store' });
    response.end();
  });
  const sockets = attachDistributionListener(server, maxConnections, dependencies);
  return {
    server,
    // 接続終了は既存の切断処理を通し、上流の停止証跡は別途照合する。
    shutdown() {
      const closed = new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
      server.closeAllConnections();
      for (const client of sockets.clients) client.terminate();
      return closed;
    },
  };
}

// 実設定と対象モデル・機能の送信前確認が受け入れられるまで接続しない。
function distributionPolicyVerified(): boolean {
  return false;
}
