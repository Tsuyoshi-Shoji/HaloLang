/// `POST /v1/device/tokens` に送る端末プラットフォーム。
enum DevicePlatform {
  ios('ios'),
  android('android'),
  local('local');

  const DevicePlatform(this.code);

  final String code;
}

/// 端末の真正性証明（App Attest / Play Integrity / ローカル開発）。
abstract interface class DeviceAttestation {
  DevicePlatform get platform;

  /// clientDataHash（SHA-256）に対する証明を作り、トークン要求の body に
  /// 追加するフィールドを返す。
  Future<Map<String, String>> createProof(List<int> clientDataHash);

  /// サーバーがトークンを発行したとき（証明が受理されたとき）に呼ぶ。
  Future<void> onAccepted();

  /// サーバーが 401 `ATTESTATION_REQUIRED` を返したときに呼ぶ。
  /// 鍵を作り直して attestation からやり直せる場合は true を返す。
  Future<bool> resetAfterAttestationRequired();
}

enum DeviceTokenFailure {
  /// 端末が真正性確認に対応していない。
  unsupported,

  /// 通信失敗・サーバー拒否・不正な応答。
  unavailable,

  /// レート制限。
  rateLimited,
}

class DeviceTokenException implements Exception {
  const DeviceTokenException(this.failure);

  final DeviceTokenFailure failure;

  @override
  String toString() => 'DeviceTokenException(${failure.name})';
}

/// API 呼び出し用の短期アクセストークンを提供する。
abstract interface class AccessTokenProvider {
  /// 有効なアクセストークンを返す。必要ならサーバーから取得する。
  Future<String> accessToken();

  /// サーバーに拒否されたトークンを破棄する（次回は再取得する）。
  void invalidate(String token);
}
