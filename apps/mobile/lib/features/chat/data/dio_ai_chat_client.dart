import 'dart:async';
import 'dart:convert';

import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/features/chat/data/chat_sse_decoder.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:intl/intl.dart' as intl;

class DioAiChatClient implements AiChatClient {
  DioAiChatClient(
    this._dio,
    this._authorizer, {
    this.serverManagedHistory = false,
    this.externalAiGate,
    this.onUnauthorized,
    this.responsePath = '/v1/chat/responses',
  }) {
    final baseUri = Uri.tryParse(_dio.options.baseUrl);
    if (baseUri == null ||
        baseUri.scheme != 'https' ||
        !baseUri.hasAuthority ||
        baseUri.userInfo.isNotEmpty ||
        baseUri.query.isNotEmpty ||
        baseUri.fragment.isNotEmpty) {
      throw ArgumentError.value(
        _dio.options.baseUrl,
        'dio.options.baseUrl',
        'A valid HTTPS backend URL is required.',
      );
    }
    if (responsePath != '/v1/chat/responses' &&
        !RegExp(
          r'^/v1/calls/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/turns$',
          caseSensitive: false,
        ).hasMatch(responsePath)) {
      throw ArgumentError.value(responsePath, 'responsePath');
    }
  }

  final Dio _dio;
  final ChatRequestAuthorizer _authorizer;
  final bool serverManagedHistory;
  final ExternalAiSendGate? externalAiGate;
  final void Function(String token)? onUnauthorized;
  final String responsePath;

  @override
  Stream<ChatGenerationEvent> generateResponse(ChatGenerationRequest request) {
    final cancelToken = CancelToken();
    final cancellation = ChatCancellationSignal();
    late final StreamController<ChatGenerationEvent> controller;
    controller = StreamController<ChatGenerationEvent>(
      onListen: () => unawaited(
        _runGeneration(request, controller, cancelToken, cancellation),
      ),
      onCancel: () {
        cancellation.cancel();
        if (!cancelToken.isCancelled) {
          cancelToken.cancel('Chat response stream cancelled.');
        }
      },
    );
    return controller.stream;
  }

  Future<void> _runGeneration(
    ChatGenerationRequest request,
    StreamController<ChatGenerationEvent> controller,
    CancelToken cancelToken,
    ChatCancellationSignal cancellation,
  ) async {
    Timer? progressTimer;
    var timedOut = false;
    void watchProgress() {
      progressTimer?.cancel();
      progressTimer = Timer(const Duration(seconds: 60), () {
        if (cancellation.isCancelled) return;
        timedOut = true;
        cancelToken.cancel('Chat generation timed out.');
      });
    }

    try {
      Response<ResponseBody>? response;
      for (var attempt = 0; attempt < 2; attempt++) {
        final authorization = await _authorizer.authorize(
          cancellation: cancellation,
        );
        if (cancellation.isCancelled) return;
        if (authorization.accessToken.isEmpty) {
          throw const ChatApiException(ChatFailureKind.authentication);
        }
        // トークン取得・更新を待つ間に撤回されていないか、各送信の直前に確認する。
        final gate = externalAiGate;
        if (gate != null) {
          bool allowed;
          try {
            allowed = await gate.allowsExternalSend();
          } on Object {
            allowed = false;
          }
          if (cancellation.isCancelled) return;
          if (!allowed) {
            throw const ChatApiException(
              ChatFailureKind.externalAiConsentRequired,
            );
          }
        }
        final current = await _dio.post<ResponseBody>(
          responsePath,
          data: _requestBody(request),
          cancelToken: cancelToken,
          options: Options(
            responseType: ResponseType.stream,
            followRedirects: false,
            contentType: Headers.jsonContentType,
            headers: {
              Headers.acceptHeader: 'text/event-stream',
              'Authorization': 'Bearer ${authorization.accessToken}',
            },
            sendTimeout: const Duration(seconds: 10),
            receiveTimeout: const Duration(seconds: 60),
            validateStatus: (_) => true,
          ),
        );
        if (current.statusCode == 200) {
          response = current;
          break;
        }
        final code = await _readErrorCode(current.data);
        if (current.statusCode == 401) {
          onUnauthorized?.call(authorization.accessToken);
          // 期限切れ・失効したトークンは1回だけ取り直して再送する。
          if (code == 'UNAUTHENTICATED' && attempt == 0) continue;
        }
        if (kDebugMode) {
          // 本文・ID・トークンは出さず、経路種別と状態だけを出す。
          debugPrint(
            'chat_api_failure route=${responsePath.startsWith('/v1/calls/') ? 'call_turn' : 'chat'} '
            'status=${current.statusCode} kind=${_failureForResponse(current.statusCode, code).name}',
          );
        }
        throw ChatApiException(
          _failureForResponse(current.statusCode, code),
          retryAt: _retryAt(current.headers.value('retry-after')),
        );
      }
      final body = response?.data;
      if (body == null) {
        throw const ChatApiException(ChatFailureKind.protocol);
      }
      final events = decodeChatSse(
        body.stream,
        expectedRequestId: request.requestId,
      );
      // コメントなどが届き続けても生成イベントが止まったままなら終了する。
      watchProgress();
      await for (final event in events) {
        if (cancellation.isCancelled) break;
        watchProgress();
        controller.add(event);
      }
    } on DioException catch (error) {
      if (!cancellation.isCancelled) {
        controller.addError(
          ChatApiException(
            timedOut ? ChatFailureKind.timeout : _failureForDio(error),
          ),
        );
      }
    } catch (error, stackTrace) {
      if (!cancellation.isCancelled) {
        controller.addError(error, stackTrace);
      }
    } finally {
      progressTimer?.cancel();
      cancellation.cancel();
      if (!cancelToken.isCancelled) {
        cancelToken.cancel('Chat response stream closed.');
      }
      await controller.close();
    }
  }

  Map<String, Object?> _requestBody(ChatGenerationRequest request) => {
    'requestId': request.requestId,
    'conversationId': request.conversationId,
    'partnerId': request.partnerId,
    'learningLanguage': switch (request.learningLanguage) {
      LearningLanguage.ja => 'ja',
      LearningLanguage.en => 'en',
      LearningLanguage.zh => 'zh-Hans',
      LearningLanguage.ko => 'ko',
    },
    'voiceType': request.voiceType,
    'conversationMode': request.conversationMode.name,
    'message': {'id': request.messageId, 'text': request.messageText},
    if (serverManagedHistory) 'continuation': request.continuation,
    if (request.scenario case final scenario?) 'scenario': scenario.toJson(),
    if (request.reviewVocabularyIds.isNotEmpty)
      'reviewVocabularyIds': request.reviewVocabularyIds,
    'history': [
      if (!serverManagedHistory)
        for (final message in request.history)
          {'role': message.role.name, 'text': message.text},
    ],
  };

  Future<String?> _readErrorCode(ResponseBody? body) async {
    if (body == null) return null;
    final bytes = <int>[];
    await for (final chunk in body.stream) {
      final remaining = 65536 - bytes.length;
      if (remaining <= 0) break;
      bytes.addAll(chunk.take(remaining));
      if (chunk.length > remaining) break;
    }
    try {
      final Object? decoded = jsonDecode(
        utf8.decode(bytes, allowMalformed: true),
      );
      if (decoded case {'error': {'code': final String code}}) return code;
    } on FormatException {
      return null;
    }
    return null;
  }

  ChatFailureKind _failureForResponse(int? statusCode, String? code) {
    final fromCode = chatFailureKindFromCode(code ?? '');
    if (fromCode != ChatFailureKind.unknown) return fromCode;
    return switch (statusCode) {
      400 => ChatFailureKind.invalidInput,
      401 => ChatFailureKind.authentication,
      403 => ChatFailureKind.featureUnavailable,
      413 => ChatFailureKind.payloadTooLarge,
      429 => ChatFailureKind.rateLimited,
      409 => ChatFailureKind.conflict,
      503 => ChatFailureKind.serviceUnavailable,
      _ => ChatFailureKind.network,
    };
  }

  ChatFailureKind _failureForDio(DioException error) => switch (error.type) {
    DioExceptionType.connectionTimeout ||
    DioExceptionType.sendTimeout ||
    DioExceptionType.receiveTimeout ||
    DioExceptionType.transformTimeout => ChatFailureKind.timeout,
    DioExceptionType.connectionError ||
    DioExceptionType.badCertificate => ChatFailureKind.network,
    DioExceptionType.cancel => ChatFailureKind.interrupted,
    DioExceptionType.badResponse ||
    DioExceptionType.unknown => ChatFailureKind.network,
  };

  DateTime? _retryAt(String? value) {
    if (value == null) return null;
    final seconds = int.tryParse(value);
    if (seconds != null && seconds >= 0) {
      return DateTime.now().toUtc().add(Duration(seconds: seconds));
    }
    final date = DateTime.tryParse(value);
    if (date != null) return date.toUtc();
    try {
      return intl.DateFormat(
        'EEE, dd MMM yyyy HH:mm:ss \'GMT\'',
        'en_US',
      ).parseUtc(value);
    } on FormatException {
      return null;
    }
  }
}

class UnavailableAiChatClient implements AiChatClient {
  const UnavailableAiChatClient();

  @override
  Stream<ChatGenerationEvent> generateResponse(
    ChatGenerationRequest request,
  ) async* {
    throw const ChatApiException(ChatFailureKind.notConfigured);
  }
}
