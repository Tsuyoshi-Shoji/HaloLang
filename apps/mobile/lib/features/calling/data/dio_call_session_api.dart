import 'dart:math';

import 'package:dio/dio.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/calling/domain/call_session_api.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

class DioCallSessionApi implements CallSessionApi {
  DioCallSessionApi(this._api);

  static final _sessionIdPattern = RegExp(r'^[A-Za-z0-9_-]{1,128}$');
  static final _random = Random.secure();

  final ApiClient _api;

  @override
  Future<CallSession> create({
    required RealtimeCallRequest request,
    required String offerSdp,
  }) async {
    if (!offerSdp.startsWith('v=0') || offerSdp.length > 256 * 1024) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    final idempotencyKey = _createIdempotencyKey();
    final response = await _request(
      'POST',
      '/v1/calls/sessions',
      data: {
        'learningLanguage': _languageCode(request.learningLanguage),
        'conversationMode': request.conversationMode.name,
        'voiceType': request.voiceType.name,
        'offerSdp': offerSdp,
      },
      idempotencyKey: idempotencyKey,
    );
    final body = _record(response.data);
    final sessionId = body?['sessionId'];
    final answerSdp = body?['answerSdp'];
    final expiresAtValue = body?['expiresAt'];
    final expiresAt = expiresAtValue is String
        ? DateTime.tryParse(expiresAtValue)?.toUtc()
        : null;
    final now = DateTime.now().toUtc();
    if (response.statusCode != 201 ||
        sessionId is! String ||
        !_sessionIdPattern.hasMatch(sessionId) ||
        answerSdp is! String ||
        !answerSdp.startsWith('v=0') ||
        expiresAt == null ||
        !expiresAt.isAfter(now) ||
        expiresAt.isAfter(now.add(const Duration(minutes: 30)))) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    return CallSession(
      id: sessionId,
      answerSdp: answerSdp,
      expiresAt: expiresAt,
    );
  }

  @override
  Future<CallSessionStatus> getStatus(String sessionId) async {
    _validateSessionId(sessionId);
    final response = await _request('GET', '/v1/calls/sessions/$sessionId');
    final body = _record(response.data);
    if (response.statusCode != 200 || body == null) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    final state = body['state'];
    if (state == 'active') {
      return const CallSessionStatus(
        isEnded: false,
        endReason: CallSessionEndReason.unknown,
      );
    }
    if (state != 'ended') {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
    final reason = switch (body['endReason']) {
      'user' => CallSessionEndReason.user,
      'moderation' => CallSessionEndReason.moderation,
      'limit' => CallSessionEndReason.limit,
      'provider' => CallSessionEndReason.provider,
      _ => CallSessionEndReason.unknown,
    };
    return CallSessionStatus(isEnded: true, endReason: reason);
  }

  @override
  Future<void> end(String sessionId) async {
    _validateSessionId(sessionId);
    final response = await _request(
      'POST',
      '/v1/calls/sessions/$sessionId/end',
    );
    final body = _record(response.data);
    if (response.statusCode != 200 || body?['state'] != 'ended') {
      throw const RealtimeCallException(
        RealtimeCallFailureKind.stopUnconfirmed,
      );
    }
  }

  Future<Response<Object?>> _request(
    String method,
    String path, {
    Object? data,
    String? idempotencyKey,
  }) async {
    try {
      final response = await _api.request(
        method,
        path,
        data: data,
        idempotencyKey: idempotencyKey,
      );
      if (response.statusCode == 401 || response.statusCode == 403) {
        throw const RealtimeCallException(
          RealtimeCallFailureKind.notAuthorized,
        );
      }
      final statusCode = response.statusCode;
      if (statusCode != null && (statusCode >= 500 || statusCode == 429)) {
        throw const RealtimeCallException(RealtimeCallFailureKind.unavailable);
      }
      return response;
    } on RealtimeCallException {
      rethrow;
    } on ApiAuthFailure catch (error) {
      throw RealtimeCallException(
        error == ApiAuthFailure.expired
            ? RealtimeCallFailureKind.notAuthorized
            : RealtimeCallFailureKind.unavailable,
      );
    } on DioException {
      throw const RealtimeCallException(RealtimeCallFailureKind.unavailable);
    }
  }

  void _validateSessionId(String sessionId) {
    if (!_sessionIdPattern.hasMatch(sessionId)) {
      throw const RealtimeCallException(RealtimeCallFailureKind.protocol);
    }
  }

  Map<String, Object?>? _record(Object? value) =>
      value is Map<String, Object?> ? value : null;

  String _createIdempotencyKey() => List<int>.generate(
    24,
    (_) => _random.nextInt(256),
    growable: false,
  ).map((byte) => byte.toRadixString(16).padLeft(2, '0')).join();

  String _languageCode(LearningLanguage language) => switch (language) {
    LearningLanguage.ja => 'ja',
    LearningLanguage.en => 'en',
    LearningLanguage.zh => 'zh-Hans',
    LearningLanguage.ko => 'ko',
  };
}
