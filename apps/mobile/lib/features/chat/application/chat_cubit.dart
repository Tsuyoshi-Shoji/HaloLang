import 'dart:async';
import 'dart:math';
import 'package:halolang/core/models/unique_id.dart';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/logging/app_logger.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/chat/application/chat_state.dart';
import 'package:halolang/features/chat/application/chat_data_consent.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/chat_conversation.dart';
import 'package:halolang/features/chat/domain/chat_message.dart';
import 'package:halolang/features/chat/domain/chat_scenario.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';

const maxChatMessageCodePoints = 2000;
const maxChatHistoryMessages = 20;
const maxChatHistoryCodePoints = 12000;

class ChatCubit extends Cubit<ChatState> {
  ChatCubit(
    this._client,
    this._loadProfile,
    this._sessions, {
    this._fetchEntitlement,
    this.dataConsent,
    this._occupationLearning,
    String? conversationId,
    String Function()? idGenerator,
    int Function(int max)? randomIndex,
  }) : _idGenerator = idGenerator ?? createChatId,
       _randomIndex = randomIndex ?? Random().nextInt,
       _requestedConversationId = conversationId,
       super(
         ChatState.loading(conversationId ?? (idGenerator ?? createChatId)()),
       );

  final AiChatClient _client;
  final LoadProfileUseCase _loadProfile;
  final ChatSessionRepository _sessions;
  final FetchEntitlementUseCase? _fetchEntitlement;
  final ChatDataConsent? dataConsent;
  final OccupationLearningRepository? _occupationLearning;
  final String Function() _idGenerator;
  final int Function(int max) _randomIndex;
  final String? _requestedConversationId;
  StreamSubscription<ChatGenerationEvent>? _generation;
  ChatMessage? _activeUserMessage;
  ChatMessage? _activeAssistantMessage;
  bool _activeGenerationStarted = false;
  bool _isLoadingProfile = false;
  bool _isDeleting = false;

  Future<void> loadProfile() async {
    if (_isLoadingProfile ||
        (state.loadStatus != ChatLoadStatus.loading &&
            state.loadStatus != ChatLoadStatus.failure)) {
      return;
    }
    _isLoadingProfile = true;
    emit(
      state.copyWith(loadStatus: ChatLoadStatus.loading, clearFailure: true),
    );
    try {
      final fetchEntitlement = _fetchEntitlement;
      final entitlement = fetchEntitlement == null
          ? null
          : await fetchEntitlement();
      if (isClosed) return;
      final plan = switch (entitlement) {
        Success(value: final value) => value,
        _ => null,
      };
      final isPaid = hasPaidSubscription(plan);
      final isPremium = hasPremiumSubscription(plan);
      if (_requestedConversationId != null) {
        final conversation = await _sessions.openConversation(
          _requestedConversationId,
        );
        if (isClosed) return;
        if (conversation == null) {
          emit(
            state.copyWith(
              loadStatus: ChatLoadStatus.failure,
              failure: const ChatApiException(
                ChatFailureKind.conversationUnavailable,
              ),
            ),
          );
          return;
        }
        emit(
          ChatState(
            conversationId: conversation.id,
            loadStatus: ChatLoadStatus.ready,
            messages: conversation.messages,
            learningLanguage: conversation.learningLanguage,
            conversationMode: conversation.conversationMode,
            voiceType: conversation.voiceType,
            canUsePaidFeatures: isPaid,
            canUsePremiumFeatures: isPremium,
            scenario: conversation.scenario,
          ),
        );
        if (conversation.scenario case final scenario?) {
          await _loadSceneCatalog(scenario.occupation);
        }
        return;
      }
      final result = await _loadProfile();
      if (isClosed) return;
      switch (result) {
        case Failure():
        case Success(value: null):
          emit(
            state.copyWith(
              loadStatus: ChatLoadStatus.failure,
              failure: const ChatApiException(
                ChatFailureKind.profileUnavailable,
              ),
            ),
          );
        case Success(value: final profile?):
          emit(
            ChatState(
              conversationId: state.conversationId,
              loadStatus: ChatLoadStatus.ready,
              messages: state.messages,
              learningLanguage: profile.learningLanguage,
              conversationMode: profile.conversationMode,
              voiceType: ChatVoiceType.male,
              canUsePaidFeatures: isPaid,
              canUsePremiumFeatures: isPremium,
              isNewConversation: true,
            ),
          );
          _persistConversation(create: true, updateTimestamp: true);
          final occupation = profile.occupation;
          if (isPaid &&
              profile.conversationMode == ConversationMode.business &&
              occupation != null &&
              occupation.hasScenarios) {
            await _loadSceneCatalog(occupation);
          }
      }
    } on ChatApiException catch (failure) {
      if (!isClosed) {
        emit(
          state.copyWith(loadStatus: ChatLoadStatus.failure, failure: failure),
        );
      }
    } finally {
      _isLoadingProfile = false;
    }
  }

  Future<void> retryProfileLoad() => loadProfile();

  /// 場面カタログの取得失敗は通常の会話を妨げないため、場面選択を出さないだけにする。
  Future<void> _loadSceneCatalog(Occupation occupation) async {
    final repository = _occupationLearning;
    if (repository == null) return;
    try {
      final catalog = await repository.fetchScenes(occupation);
      if (isClosed || state.loadStatus != ChatLoadStatus.ready) return;
      emit(state.copyWith(sceneCatalog: catalog));
    } on OccupationLearningFailure {
      return;
    }
  }

  /// [scene] が null なら場面なしの通常のビジネス会話にする。
  void selectScene(OccupationScene? scene) {
    final catalog = state.sceneCatalog;
    if (state.loadStatus != ChatLoadStatus.ready ||
        !state.canSelectScenario ||
        catalog == null ||
        (scene != null && catalog.sceneById(scene.sceneId) == null)) {
      return;
    }
    if (_sessions.findConversation(state.conversationId) == null) {
      _showConversationUnavailable();
      return;
    }
    emit(
      scene == null
          ? state.copyWith(clearScenario: true)
          : state.copyWith(
              scenario: ChatScenario(
                occupation: catalog.occupation,
                sceneId: scene.sceneId,
              ),
            ),
    );
    _persistConversation();
  }

  void selectRandomScene() {
    final scenes = state.sceneCatalog?.scenes ?? const [];
    if (scenes.isEmpty) return;
    selectScene(scenes[_randomIndex(scenes.length)]);
  }

  void selectVoice(ChatVoiceType voice) {
    if (state.loadStatus != ChatLoadStatus.ready ||
        !state.canSelectVoice ||
        state.voiceType == voice) {
      return;
    }
    if (_sessions.findConversation(state.conversationId) == null) {
      _showConversationUnavailable();
      return;
    }
    emit(state.copyWith(voiceType: voice));
    _persistConversation();
  }

  Future<bool> deleteConversation() async {
    if (state.loadStatus != ChatLoadStatus.ready ||
        state.isGenerating ||
        _isDeleting) {
      return false;
    }
    _isDeleting = true;
    try {
      final removed = await _sessions.removeConversation(state.conversationId);
      if (removed && !isClosed) _showConversationUnavailable();
      return removed;
    } on ChatApiException {
      if (!isClosed &&
          _sessions.findConversation(state.conversationId) == null) {
        _showConversationUnavailable();
      }
      return false;
    } finally {
      _isDeleting = false;
    }
  }

  bool _canSend() {
    if (state.loadStatus != ChatLoadStatus.ready ||
        state.isGenerating ||
        _isDeleting ||
        !state.canSend) {
      return false;
    }
    if (_sessions.findConversation(state.conversationId) != null) return true;
    _showConversationUnavailable();
    return false;
  }

  void _showConversationUnavailable() {
    emit(
      ChatState.loading(state.conversationId).copyWith(
        loadStatus: ChatLoadStatus.failure,
        failure: const ChatApiException(
          ChatFailureKind.conversationUnavailable,
        ),
      ),
    );
  }

  Future<void> sendMessage(String text) async {
    if (!_canSend()) return;
    final messageText = text.trim();
    if (messageText.isEmpty) return;
    if (messageText.runes.length > maxChatMessageCodePoints) {
      emit(
        state.copyWith(
          failure: const ChatApiException(ChatFailureKind.payloadTooLarge),
        ),
      );
      return;
    }
    final userMessage = ChatMessage(
      id: _idGenerator(),
      role: ChatMessageRole.user,
      text: messageText,
      createdAt: DateTime.now().toUtc(),
      status: ChatMessageStatus.sending,
    );
    final assistantMessage = ChatMessage(
      id: _idGenerator(),
      role: ChatMessageRole.assistant,
      text: '',
      createdAt: DateTime.now().toUtc(),
      status: ChatMessageStatus.sending,
      replyToMessageId: userMessage.id,
    );
    emit(
      state.copyWith(
        messages: [...state.messages, userMessage, assistantMessage],
        isGenerating: true,
        clearFailure: true,
      ),
    );
    _persistConversation(updateTimestamp: true);
    await _generateResponse(userMessage, assistantMessage);
  }

  Future<void> retryMessage(String messageId) async {
    if (!_canSend()) return;
    final failedMessage = state.messages
        .where(
          (message) =>
              message.id == messageId &&
              message.role == ChatMessageRole.user &&
              message.status == ChatMessageStatus.failed,
        )
        .firstOrNull;
    if (failedMessage != null) {
      final assistantMessage = ChatMessage(
        id: _idGenerator(),
        role: ChatMessageRole.assistant,
        text: '',
        createdAt: DateTime.now().toUtc(),
        status: ChatMessageStatus.sending,
        replyToMessageId: failedMessage.id,
      );
      _replaceMessages([
        ...state.messages.map(
          (message) => message.id == failedMessage.id
              ? message.copyWith(status: ChatMessageStatus.sending)
              : message,
        ),
        assistantMessage,
      ], updateTimestamp: true);
      emit(state.copyWith(isGenerating: true, clearFailure: true));
      await _generateResponse(
        failedMessage.copyWith(status: ChatMessageStatus.sending),
        assistantMessage,
      );
      return;
    }

    final interruptedMessage = state.messages
        .where(
          (message) =>
              message.id == messageId &&
              message.role == ChatMessageRole.assistant &&
              message.status == ChatMessageStatus.interrupted,
        )
        .firstOrNull;
    if (interruptedMessage == null) return;
    final userMessage = state.messages
        .where((message) => message.id == interruptedMessage.replyToMessageId)
        .firstOrNull;
    if (userMessage == null) return;
    final retryAssistant = interruptedMessage.copyWith(
      text: '',
      status: ChatMessageStatus.sending,
    );
    _replaceMessages(
      state.messages
          .map(
            (message) =>
                message.id == retryAssistant.id ? retryAssistant : message,
          )
          .toList(),
      updateTimestamp: true,
    );
    emit(state.copyWith(isGenerating: true, clearFailure: true));
    await _generateResponse(userMessage, retryAssistant);
  }

  Future<void> _generateResponse(
    ChatMessage userMessage,
    ChatMessage assistantMessage,
  ) async {
    final learningLanguage = state.learningLanguage;
    final conversationMode = state.conversationMode;
    final voiceType = state.voiceType ?? ChatVoiceType.male;
    if (learningLanguage == null || conversationMode == null) {
      _failGeneration(
        userMessage,
        assistantMessage,
        const ChatApiException(ChatFailureKind.profileUnavailable),
        started: false,
      );
      return;
    }
    _activeUserMessage = userMessage;
    _activeAssistantMessage = assistantMessage;
    _activeGenerationStarted = false;
    var started = false;
    var completed = false;
    final request = ChatGenerationRequest(
      requestId: _idGenerator(),
      conversationId: state.conversationId,
      partnerId: '${_languageCode(learningLanguage)}_${voiceType.name}',
      learningLanguage: learningLanguage,
      voiceType: voiceType.name,
      conversationMode: conversationMode,
      messageId: userMessage.id,
      messageText: userMessage.text,
      history: _historyBefore(userMessage.id),
      continuation: state.messages.any(
        (message) => message.generationRequestId != null,
      ),
      scenario: state.scenario,
      reviewVocabularyIds: await _reviewVocabularyIds(),
    );
    final done = Completer<void>();
    try {
      _generation = _client
          .generateResponse(request)
          .listen(
            (event) {
              if (isClosed) return;
              switch (event) {
                case ChatResponseStarted():
                  started = true;
                  _activeGenerationStarted = true;
                  _updateMessage(
                    userMessage.id,
                    (message) =>
                        message.copyWith(status: ChatMessageStatus.sent),
                  );
                  _updateMessage(
                    assistantMessage.id,
                    (message) =>
                        message.copyWith(status: ChatMessageStatus.streaming),
                  );
                case ChatResponseDelta(:final text):
                  if (!started) {
                    _failGeneration(
                      userMessage,
                      assistantMessage,
                      const ChatApiException(ChatFailureKind.protocol),
                      started: false,
                    );
                    unawaited(_generation?.cancel());
                    if (!done.isCompleted) done.complete();
                    return;
                  }
                  _updateMessage(assistantMessage.id, (message) {
                    return message.copyWith(
                      text: '${message.text}$text',
                      status: ChatMessageStatus.streaming,
                    );
                  });
                case ChatResponseCompleted():
                  if (!started) {
                    _failGeneration(
                      userMessage,
                      assistantMessage,
                      const ChatApiException(ChatFailureKind.protocol),
                      started: false,
                    );
                  } else {
                    completed = true;
                    _updateMessage(
                      assistantMessage.id,
                      (message) => message.copyWith(
                        status: ChatMessageStatus.sent,
                        generationRequestId: request.requestId,
                      ),
                      updateTimestamp: true,
                    );
                    emit(
                      state.copyWith(isGenerating: false, clearFailure: true),
                    );
                    _clearActiveGeneration();
                  }
              }
            },
            onError: (Object error, StackTrace stackTrace) {
              if (isClosed) return;
              final failure = error is ChatApiException
                  ? error
                  : const ChatApiException(ChatFailureKind.unknown);
              _failGeneration(
                userMessage,
                assistantMessage,
                failure,
                started: started,
              );
              if (!done.isCompleted) done.complete();
            },
            onDone: () {
              if (isClosed) {
                if (!done.isCompleted) done.complete();
                return;
              }
              if (!completed && state.isGenerating) {
                _failGeneration(
                  userMessage,
                  assistantMessage,
                  const ChatApiException(ChatFailureKind.interrupted),
                  started: started,
                );
              }
              if (!done.isCompleted) done.complete();
            },
            cancelOnError: false,
          );
      await done.future;
      if (completed) await _recordScenarioTurn(userMessage.text);
    } on ChatApiException catch (failure) {
      _failGeneration(userMessage, assistantMessage, failure, started: started);
    } finally {
      _generation = null;
    }
  }

  List<ChatHistoryMessage> _historyBefore(String messageId) {
    final messages = <ChatHistoryMessage>[];
    var codePoints = 0;
    final currentIndex = state.messages.indexWhere(
      (message) => message.id == messageId,
    );
    if (currentIndex <= 0) return messages;
    for (final message in state.messages.take(currentIndex).toList().reversed) {
      if (message.status != ChatMessageStatus.sent) continue;
      final length = message.text.runes.length;
      if (messages.length == maxChatHistoryMessages ||
          codePoints + length > maxChatHistoryCodePoints) {
        break;
      }

      messages.add(ChatHistoryMessage(role: message.role, text: message.text));
      codePoints += length;
    }
    return messages.reversed.toList();
  }

  Future<List<String>> _reviewVocabularyIds() async {
    final scenario = state.scenario;
    final catalog = state.sceneCatalog;
    final repository = _occupationLearning;
    if (scenario == null || catalog == null || repository == null) {
      return const [];
    }
    try {
      final records = await repository.fetchRecords();
      final record = records
          .where(
            (item) =>
                item.learningLanguage == state.learningLanguage &&
                item.occupation == scenario.occupation,
          )
          .firstOrNull;
      if (record == null) return const [];
      final reviewIds = record.reviewVocabularyIds;
      return catalog.scenes
          .where((scene) => scene.sceneId != scenario.sceneId)
          .expand((scene) => scene.vocabulary)
          .where((item) => reviewIds.contains(item.id))
          .take(3)
          .map((item) => item.id)
          .toList();
    } on Object {
      AppLogger.warning('learning_records_load_failed');
      return const [];
    }
  }

  Future<void> _recordScenarioTurn(String userText) async {
    final scenario = state.scenario;
    final catalog = state.sceneCatalog;
    final language = state.learningLanguage;
    final repository = _occupationLearning;
    if (scenario == null ||
        catalog == null ||
        language == null ||
        repository == null) {
      return;
    }
    final scene = catalog.sceneById(scenario.sceneId);
    if (scene == null) return;
    try {
      await repository.recordScenarioTurn(
        learningLanguage: language,
        catalog: catalog,
        scene: scene,
        userText: userText,
      );
    } on Object {
      AppLogger.warning('learning_record_update_failed');
    }
  }

  void _failGeneration(
    ChatMessage userMessage,
    ChatMessage assistantMessage,
    ChatApiException failure, {
    required bool started,
  }) {
    if (isClosed) return;
    if (failure.kind == ChatFailureKind.conversationUnavailable) {
      _sessions.deleteConversation(state.conversationId);
      _showConversationUnavailable();
      _clearActiveGeneration();
      return;
    }
    final messages = state.messages.map((message) {
      if (message.id == userMessage.id) {
        return message.copyWith(
          status: started ? ChatMessageStatus.sent : ChatMessageStatus.failed,
        );
      }
      if (message.id == assistantMessage.id) {
        return message.copyWith(
          status: started
              ? ChatMessageStatus.interrupted
              : ChatMessageStatus.failed,
        );
      }
      return message;
    }).toList();
    emit(
      state.copyWith(messages: messages, isGenerating: false, failure: failure),
    );
    _persistConversation(updateTimestamp: true);
    _clearActiveGeneration();
  }

  void _updateMessage(
    String messageId,
    ChatMessage Function(ChatMessage message) update, {
    bool updateTimestamp = false,
  }) {
    _replaceMessages(
      state.messages
          .map((message) => message.id == messageId ? update(message) : message)
          .toList(),
      updateTimestamp: updateTimestamp,
    );
  }

  void _replaceMessages(
    List<ChatMessage> messages, {
    bool updateTimestamp = false,
  }) {
    emit(state.copyWith(messages: messages));
    _persistConversation(updateTimestamp: updateTimestamp);
  }

  void _persistConversation({
    bool create = false,
    bool updateTimestamp = false,
  }) {
    final learningLanguage = state.learningLanguage;
    final conversationMode = state.conversationMode;
    if (learningLanguage == null || conversationMode == null) return;
    final existing = _sessions.findConversation(state.conversationId);
    if (existing == null && !create) return;
    final now = DateTime.now().toUtc();
    _sessions.saveConversation(
      ChatConversation(
        id: state.conversationId,
        learningLanguage: learningLanguage,
        voiceType: state.voiceType ?? ChatVoiceType.male,
        conversationMode: conversationMode,
        createdAt: existing?.createdAt ?? now,
        updatedAt: updateTimestamp || existing == null
            ? now
            : existing.updatedAt,
        messages: state.messages,
        scenario: state.scenario,
      ),
    );
  }

  void _clearActiveGeneration() {
    _activeUserMessage = null;
    _activeAssistantMessage = null;
    _activeGenerationStarted = false;
  }

  String _languageCode(LearningLanguage language) => switch (language) {
    LearningLanguage.ja => 'ja',
    LearningLanguage.en => 'en',
    LearningLanguage.zh => 'zh-Hans',
    LearningLanguage.ko => 'ko',
  };

  @override
  Future<void> close() async {
    final userMessage = _activeUserMessage;
    final assistantMessage = _activeAssistantMessage;
    if (state.isGenerating && userMessage != null && assistantMessage != null) {
      _failGeneration(
        userMessage,
        assistantMessage,
        const ChatApiException(ChatFailureKind.interrupted),
        started: _activeGenerationStarted,
      );
    }
    await _generation?.cancel();
    return super.close();
  }
}

String createChatId() => createUniqueId();
