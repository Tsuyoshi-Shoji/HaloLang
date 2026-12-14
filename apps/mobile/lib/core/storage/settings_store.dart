import 'package:halolang/core/errors/result.dart';

/// 端末内の設定値（key-value）を保存する。
///
/// 本番はアプリ DB（`DriftSettingsStore`）、テストや旧データの読み出しは
/// `SecureSettingsStore` を使う。
abstract interface class SettingsStore {
  Future<Result<String?>> read(String key);

  Future<Result<void>> write(String key, String value);

  Future<Result<void>> delete(String key);
}
