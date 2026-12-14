/// 匿名端末 ID（UUID v4）を提供する。
///
/// 利用者アカウントは持たないため、API 利用者の識別はこの ID だけで行う。
/// 端末フィンガープリントは使わず、失われた場合は新しい ID を発行する。
abstract interface class DeviceIdentity {
  Future<String> loadDeviceId();
}
