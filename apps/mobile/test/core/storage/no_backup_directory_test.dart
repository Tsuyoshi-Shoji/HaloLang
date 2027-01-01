import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/core/storage/no_backup_directory.dart';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  const nativeChannel = MethodChannel('halolang.test/no_backup_directory');
  const channel = DeviceChannel(nativeChannel);
  final messenger = binding.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(nativeChannel, null);
  });

  test('除外設定済みの絶対パスが返るとき、その保存先を利用できる', () async {
    final path = Directory.current.path;
    messenger.setMockMethodCallHandler(nativeChannel, (call) async {
      expect(call.method, 'noBackupDirectory');
      return path;
    });

    expect((await resolveNoBackupDirectory(channel: channel))?.path, path);
  });

  test('保存先が未取得・空・相対パスのとき、作業ディレクトリへ保存しない', () async {
    for (final path in <String?>[null, '', '  ', '.', 'no_backup']) {
      messenger.setMockMethodCallHandler(nativeChannel, (_) async => path);

      expect(await resolveNoBackupDirectory(channel: channel), isNull);
    }
  });

  test('OSの除外設定が失敗したとき、代替の保存先を返さない', () async {
    messenger.setMockMethodCallHandler(nativeChannel, (_) async {
      throw PlatformException(code: 'no_backup_directory_failed');
    });

    expect(await resolveNoBackupDirectory(channel: channel), isNull);
  });

  test('ネイティブ実装がないとき、永続化用の保存先を返さない', () async {
    expect(await resolveNoBackupDirectory(channel: channel), isNull);
  });
}
