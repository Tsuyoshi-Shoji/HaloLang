import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/features/chat/data/chat_sse_decoder.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';

void main() {
  test('Uint8List のストリームから SSE を読み取る', () async {
    final bytes = Uint8List.fromList(
      utf8.encode(
        'event: response.started\ndata: {"requestId":"req-1"}\n\n'
        'event: response.completed\ndata: {"requestId":"req-1"}\n\n',
      ),
    );

    final events = await decodeChatSse(
      Stream<Uint8List>.value(bytes),
      expectedRequestId: 'req-1',
    ).toList();

    expect(events, [isA<ChatResponseStarted>(), isA<ChatResponseCompleted>()]);
  });

  test('複数チャンクのSSEから開始・差分・完了イベントを読み取る', () async {
    final input = [
      utf8.encode('event: response.started\r\ndata: {"requestId":"req-1"}\r\n'),
      utf8.encode('\r\nevent: response.delta\r\ndata: {"text":"こ"}\r\n\r\n'),
      utf8.encode('event: response.delta\ndata: {"text":"んにちは"}\n\n'),
      utf8.encode(
        'event: response.completed\ndata: {"requestId":"req-1","finishReason":"stop"}\n\n',
      ),
    ];

    final events = await decodeChatSse(
      Stream.fromIterable(input),
      expectedRequestId: 'req-1',
    ).toList();

    expect(events.first, isA<ChatResponseStarted>());
    expect(events.whereType<ChatResponseDelta>().map((event) => event.text), [
      'こ',
      'んにちは',
    ]);
    expect(events.last, isA<ChatResponseCompleted>());
  });

  test('完了イベントなしで切断されたとき、中断エラーになる', () async {
    final input = utf8.encode(
      'event: response.started\ndata: {"requestId":"req-1"}\n\n'
      'event: response.delta\ndata: {"text":"partial"}\n\n',
    );

    await expectLater(
      decodeChatSse(Stream.value(input), expectedRequestId: 'req-1').toList(),
      throwsA(
        isA<ChatApiException>().having(
          (error) => error.kind,
          'kind',
          ChatFailureKind.interrupted,
        ),
      ),
    );
  });

  test('データのない完了イベントの後で切断されたとき、中断エラーになる', () async {
    final input = utf8.encode(
      'event: response.started\ndata: {"requestId":"req-1"}\n\n'
      'event: response.completed\n\n'
      'data: {"requestId":"req-1"}\n\n',
    );

    await expectLater(
      decodeChatSse(Stream.value(input), expectedRequestId: 'req-1').toList(),
      throwsA(
        isA<ChatApiException>().having(
          (error) => error.kind,
          'kind',
          ChatFailureKind.interrupted,
        ),
      ),
    );
  });

  test('サーバーのレート制限イベントを別の失敗として扱う', () async {
    final input = utf8.encode(
      'event: error\ndata: {"error":{"code":"RATE_LIMITED"}}\n\n',
    );

    await expectLater(
      decodeChatSse(Stream.value(input), expectedRequestId: 'req-1').toList(),
      throwsA(
        isA<ChatApiException>().having(
          (error) => error.kind,
          'kind',
          ChatFailureKind.rateLimited,
        ),
      ),
    );
  });

  for (final (code, expected) in [
    ('USAGE_LIMITED', ChatFailureKind.rateLimited),
    ('FEATURE_PAUSED', ChatFailureKind.featureUnavailable),
    ('CALL_CAPACITY', ChatFailureKind.serviceUnavailable),
    ('TEMPORARILY_UNAVAILABLE', ChatFailureKind.serviceUnavailable),
  ]) {
    test('$code を契約どおりの失敗種別に変換する', () async {
      final input = utf8.encode(
        'event: error\ndata: {"error":{"code":"$code"}}\n\n',
      );

      await expectLater(
        decodeChatSse(Stream.value(input), expectedRequestId: 'req-1').toList(),
        throwsA(
          isA<ChatApiException>().having(
            (error) => error.kind,
            'kind',
            expected,
          ),
        ),
      );
    });
  }
}
