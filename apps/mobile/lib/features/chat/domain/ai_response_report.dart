/// AI 応答の報告理由。
enum AiReportReason { harmful, sexual, hate, other }

enum AiReportFailure implements Exception {
  unavailable,

  /// サーバー側に対象の応答が残っていない（期限切れなど）。
  responseNotFound,
}

/// 不適切な AI 応答をサーバーへ報告する。
abstract interface class AiResponseReporter {
  /// 失敗時は [AiReportFailure] を投げる。
  Future<void> report(String requestId, AiReportReason reason);
}
