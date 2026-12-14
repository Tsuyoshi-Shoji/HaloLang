import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:mocktail/mocktail.dart';

class TestSecureStorage extends Mock implements FlutterSecureStorage {
  TestSecureStorage() {
    when(() => read(key: any(named: 'key'))).thenAnswer((invocation) async {
      if (failReads) throw PlatformException(code: 'read_failed');
      return values[invocation.namedArguments[#key]];
    });
    when(
      () => write(
        key: any(named: 'key'),
        value: any(named: 'value'),
      ),
    ).thenAnswer((invocation) async {
      writeCount++;
      await writeBarrier?.future;
      if (failWrites) throw PlatformException(code: 'write_failed');
      final key = invocation.namedArguments[#key] as String;
      final value = invocation.namedArguments[#value] as String;
      values[key] = value;
    });
  }

  final values = <String, String>{};
  bool failReads = false;
  bool failWrites = false;
  int writeCount = 0;
  Completer<void>? writeBarrier;
}

class TestLegalBundle extends CachingAssetBundle {
  bool failLoads = false;
  bool emptyPrivacy = false;

  @override
  Future<String> loadString(String key, {bool cache = true}) async {
    if (failLoads) throw FlutterError('文書の読み込み失敗');
    if (emptyPrivacy && key.contains('privacy')) return ' \n ';
    return '開発用の暫定文書。正式公開前に文書を差し替えて再同意します。';
  }

  @override
  Future<ByteData> load(String key) async =>
      throw FlutterError('テストではテキストだけを読み込みます');
}
