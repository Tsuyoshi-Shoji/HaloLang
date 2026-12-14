export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    readonly message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const errors = {
  notFound: () => new ApiError(404, 'NOT_FOUND', '対象が見つかりませんでした。'),
  validation: () =>
    new ApiError(400, 'VALIDATION_ERROR', 'リクエスト内容を確認してください。'),
  unauthenticated: () =>
    new ApiError(401, 'UNAUTHENTICATED', 'セッションを確認できませんでした。'),
  attestationFailed: () =>
    new ApiError(401, 'ATTESTATION_FAILED', 'アプリを確認できませんでした。'),
  attestationRequired: () =>
    new ApiError(401, 'ATTESTATION_REQUIRED', 'アプリの再確認が必要です。'),
  unavailable: () =>
    new ApiError(503, 'SERVICE_UNAVAILABLE', 'サービスを利用できません。'),
  notAvailable: () =>
    new ApiError(403, 'FEATURE_NOT_AVAILABLE', 'この機能は現在利用できません。'),
  tooLarge: () =>
    new ApiError(413, 'PAYLOAD_TOO_LARGE', 'リクエストが大きすぎます。'),
  rateLimited: (retryAfterSeconds = 60) =>
    new ApiError(
      429,
      'RATE_LIMITED',
      'リクエストが多すぎます。',
      retryAfterSeconds,
    ),
  safetyBlocked: () =>
    new ApiError(422, 'SAFETY_BLOCKED', '安全上の理由で応答を提供できません。'),
  freeChatBudgetExceeded: (retryAfterSeconds: number) =>
    new ApiError(429, 'FREE_MONTHLY_COST_LIMIT', '今月の無料チャットはここまでです。翌月になってからお試しください。', retryAfterSeconds),
  callBudgetExceeded: (retryAfterSeconds: number) =>
    new ApiError(429, 'CALL_MONTHLY_COST_LIMIT', '今月の通話はここまでです。翌月になってからお試しください。', retryAfterSeconds),
  conflict: (code: string) =>
    new ApiError(409, code, 'リクエストが競合しています。'),
} as const;
