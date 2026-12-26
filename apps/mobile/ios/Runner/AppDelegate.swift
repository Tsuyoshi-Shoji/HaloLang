import DeviceCheck
import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private var deviceChannel: DeviceChannelHandler?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    if let registrar = engineBridge.pluginRegistry.registrar(forPlugin: "HaloLangDeviceChannel") {
      deviceChannel = DeviceChannelHandler(messenger: registrar.messenger())
    }
  }
}

/// App Attest とバックアップ対象外ディレクトリを提供するチャネル。
///
/// 鍵 ID・証明・アサーションはログに出さない。エラーはコードだけを Dart 側へ返す。
final class DeviceChannelHandler {
  private let channel: FlutterMethodChannel

  init(messenger: FlutterBinaryMessenger) {
    channel = FlutterMethodChannel(name: "app.halolang.mobile/device", binaryMessenger: messenger)
    channel.setMethodCallHandler { [weak self] call, result in
      self?.handle(call, result: result)
    }
  }

  private func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "appAttestSupported":
      if #available(iOS 14.0, *) {
        result(DCAppAttestService.shared.isSupported)
      } else {
        result(false)
      }
    case "appAttestGenerateKey":
      generateKey(result: result)
    case "appAttestAttestKey":
      attestKey(call, result: result)
    case "appAttestAssertion":
      generateAssertion(call, result: result)
    case "noBackupDirectory":
      noBackupDirectory(result: result)
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  private func generateKey(result: @escaping FlutterResult) {
    guard #available(iOS 14.0, *), DCAppAttestService.shared.isSupported else {
      result(Self.unsupported)
      return
    }
    DCAppAttestService.shared.generateKey { keyId, error in
      DispatchQueue.main.async {
        if let keyId = keyId, error == nil {
          result(keyId)
        } else {
          result(Self.failure("app_attest_generate_failed", error))
        }
      }
    }
  }

  private func attestKey(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard #available(iOS 14.0, *), DCAppAttestService.shared.isSupported else {
      result(Self.unsupported)
      return
    }
    guard let (keyId, hash) = Self.keyAndHash(call) else {
      result(FlutterError(code: "invalid_argument", message: nil, details: nil))
      return
    }
    DCAppAttestService.shared.attestKey(keyId, clientDataHash: hash) { attestation, error in
      DispatchQueue.main.async {
        if let attestation = attestation, error == nil {
          result(attestation.base64EncodedString())
        } else {
          result(Self.failure("app_attest_attest_failed", error))
        }
      }
    }
  }

  private func generateAssertion(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard #available(iOS 14.0, *), DCAppAttestService.shared.isSupported else {
      result(Self.unsupported)
      return
    }
    guard let (keyId, hash) = Self.keyAndHash(call) else {
      result(FlutterError(code: "invalid_argument", message: nil, details: nil))
      return
    }
    DCAppAttestService.shared.generateAssertion(keyId, clientDataHash: hash) { assertion, error in
      DispatchQueue.main.async {
        if let assertion = assertion, error == nil {
          result(assertion.base64EncodedString())
        } else {
          result(Self.failure("app_attest_assertion_failed", error))
        }
      }
    }
  }

  /// 会話 DB 用。Application Support/no_backup を作成し、iCloud / iTunes バックアップから除外する。
  private func noBackupDirectory(result: @escaping FlutterResult) {
    do {
      let support = try FileManager.default.url(
        for: .applicationSupportDirectory,
        in: .userDomainMask,
        appropriateFor: nil,
        create: true
      )
      var directory = support.appendingPathComponent("no_backup", isDirectory: true)
      try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try directory.setResourceValues(values)
      result(directory.path)
    } catch {
      result(FlutterError(code: "no_backup_directory_failed", message: nil, details: nil))
    }
  }

  private static func keyAndHash(_ call: FlutterMethodCall) -> (String, Data)? {
    guard let arguments = call.arguments as? [String: Any],
      let keyId = arguments["keyId"] as? String, !keyId.isEmpty,
      let hash = arguments["clientDataHash"] as? FlutterStandardTypedData,
      hash.data.count == 32
    else {
      return nil
    }
    return (keyId, hash.data)
  }

  private static var unsupported: FlutterError {
    FlutterError(code: "unsupported", message: nil, details: nil)
  }

  private static func failure(_ code: String, _ error: Error?) -> FlutterError {
    if #available(iOS 14.0, *), let error = error as? DCError, error.code == .featureUnsupported {
      return unsupported
    }
    let detail = (error as NSError?).map { String($0.code) }
    return FlutterError(code: code, message: detail, details: nil)
  }
}