import 'dart:convert';

import 'package:halolang/features/chat/domain/ai_chat_client.dart';

Stream<ChatGenerationEvent> decodeChatSse(
  Stream<List<int>> bytes, {
  required String expectedRequestId,
}) async* {
  var eventName = '';
  final dataLines = <String>[];
  var started = false;
  var completed = false;

  Future<ChatGenerationEvent?> dispatch() async {
    if (dataLines.isEmpty) {
      eventName = '';
      return null;
    }
    final data = dataLines.join('\n');
    final name = eventName;
    dataLines.clear();
    eventName = '';
    final Object? decoded;
    try {
      decoded = jsonDecode(data);
    } on FormatException {
      throw const ChatApiException(ChatFailureKind.protocol);
    }
    if (decoded is! Map<String, Object?>) {
      throw const ChatApiException(ChatFailureKind.protocol);
    }
    switch (name) {
      case 'response.started':
        if (decoded['requestId'] != expectedRequestId || started) {
          throw const ChatApiException(ChatFailureKind.protocol);
        }
        started = true;
        return const ChatResponseStarted();
      case 'response.delta':
        final text = decoded['text'];
        if (!started || text is! String) {
          throw const ChatApiException(ChatFailureKind.protocol);
        }
        return ChatResponseDelta(text);
      case 'response.completed':
        if (!started ||
            decoded['requestId'] != expectedRequestId ||
            completed) {
          throw const ChatApiException(ChatFailureKind.protocol);
        }
        completed = true;
        return const ChatResponseCompleted();
      case 'error':
        final error = decoded['error'];
        final code = error is Map ? error['code'] : null;
        final resetAt = error is Map ? error['resetAt'] : null;
        throw ChatApiException(
          chatFailureKindFromCode(code is String ? code : ''),
          retryAt: resetAt is String ? DateTime.tryParse(resetAt) : null,
        );
      default:
        return null;
    }
  }

  await for (final line
      in bytes
          .cast<List<int>>()
          .transform(utf8.decoder)
          .transform(const LineSplitter())) {
    if (line.isEmpty) {
      final event = await dispatch();
      if (event != null) {
        yield event;
        if (event is ChatResponseCompleted) break;
      }
    } else if (line.startsWith(':')) {
      continue;
    } else if (line.startsWith('event:')) {
      eventName = line.substring(6).trimLeft();
    } else if (line.startsWith('data:')) {
      dataLines.add(line.substring(5).trimLeft());
    }
  }

  if (!completed && dataLines.isNotEmpty) {
    final event = await dispatch();
    if (event != null) yield event;
  }
  if (!completed) {
    throw const ChatApiException(ChatFailureKind.interrupted);
  }
}

ChatFailureKind chatFailureKindFromCode(String code) => switch (code) {
  'NOT_FOUND' => ChatFailureKind.conversationUnavailable,
  'VALIDATION_ERROR' => ChatFailureKind.invalidInput,
  'UNAUTHENTICATED' => ChatFailureKind.authentication,
  'APP_CHECK_FAILED' => ChatFailureKind.appCheck,
  'FEATURE_NOT_AVAILABLE' => ChatFailureKind.featureUnavailable,
  'PAYLOAD_TOO_LARGE' => ChatFailureKind.payloadTooLarge,
  'RATE_LIMITED' => ChatFailureKind.rateLimited,
  'USAGE_LIMITED' => ChatFailureKind.rateLimited,
  'FREE_MONTHLY_COST_LIMIT' => ChatFailureKind.freeMonthlyBudget,
  'CALL_MONTHLY_COST_LIMIT' => ChatFailureKind.quotaExceeded,
  'QUOTA_EXCEEDED' => ChatFailureKind.quotaExceeded,
  'GENERATION_IN_PROGRESS' ||
  'REQUEST_ALREADY_PROCESSED' ||
  'CALL_IN_PROGRESS' ||
  'CALL_ENDED' ||
  'TURN_CANCELLED' ||
  'IDEMPOTENCY_CONFLICT' => ChatFailureKind.conflict,
  'FEATURE_PAUSED' => ChatFailureKind.featureUnavailable,
  'SAFETY_BLOCKED' => ChatFailureKind.safetyBlocked,
  'CALL_CAPACITY' ||
  'TEMPORARILY_UNAVAILABLE' => ChatFailureKind.serviceUnavailable,
  'SERVICE_UNAVAILABLE' => ChatFailureKind.serviceUnavailable,
  _ => ChatFailureKind.unknown,
};
