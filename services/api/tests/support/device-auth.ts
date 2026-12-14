import type { ApiRequest, ApiResponse } from '../../src/handlers/chat-api.js';
import type { DeviceAuthDependencies } from '../../src/handlers/device-api.js';
import { MemoryDeviceRepository } from '../../src/repositories/device-repository.js';
import { LocalDevelopmentAttestationVerifier } from '../../src/security/device-attestation.js';
import { issueDeviceToken, type DevicePlatform } from '../../src/security/device-token.js';

/** テスト専用の署名鍵（32 byte 以上）。本番の秘密情報ではない。 */
export const TEST_DEVICE_TOKEN_SECRET = 'test-only-device-token-secret-0123456789';

/** ローカル開発用検証器とメモリ保存だけで構成した端末認証依存。 */
export function testDeviceAuth(): DeviceAuthDependencies {
  return {
    repository: new MemoryDeviceRepository(),
    verifiers: [new LocalDevelopmentAttestationVerifier()],
    tokenSecret: TEST_DEVICE_TOKEN_SECRET,
  };
}

/** 端末 ID に対する `Authorization` ヘッダー値を、実際の端末トークンとして発行する。 */
export function bearer(deviceId: string, platform: DevicePlatform = 'ios'): string {
  return `Bearer ${issueDeviceToken(TEST_DEVICE_TOKEN_SECRET, deviceId, platform).accessToken}`;
}

/**
 * `authenticatedSubject` を指定した要求を、その端末 ID の Bearer トークン付き要求へ変換する。
 * サーバーは呼び出し元の `authenticatedSubject` を信用しないため、既存テストの主体指定を
 * 実際のトークン検証経路に通すために使う。主体が未指定の要求はそのまま渡す。
 */
export function withBearerSubjects<T extends { handle(request: ApiRequest): Promise<ApiResponse> }>(api: T): T {
  return {
    ...api,
    handle: (request: ApiRequest) => {
      const { authenticatedSubject, ...rest } = request;
      if (authenticatedSubject === undefined) return api.handle(request);
      const headers = Object.fromEntries(
        Object.entries(rest.headers).filter(([name]) => name.toLowerCase() !== 'authorization'),
      );
      return api.handle({ ...rest, headers: { ...headers, Authorization: bearer(authenticatedSubject) } });
    },
  };
}
