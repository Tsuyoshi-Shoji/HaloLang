import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:get_it/get_it.dart';
import 'package:halolang/app/di/local_api_tls.dart';
import 'package:halolang/app/di/local_stores.dart';
import 'package:halolang/app/di/local_validation_call_entitlement.dart';
import 'package:halolang/core/device/data/device_attestations.dart';
import 'package:halolang/core/device/data/device_channel.dart';
import 'package:halolang/core/device/data/device_token_client.dart';
import 'package:halolang/core/device/data/platform_device_identity.dart';
import 'package:halolang/core/device/domain/device_attestation.dart';
import 'package:halolang/core/device/domain/device_identity.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/core/network/device_token_interceptor.dart';
import 'package:halolang/core/storage/external_ai_consent.dart';
import 'package:halolang/core/storage/local_data_retention.dart';
import 'package:halolang/core/storage/secure_settings_store.dart';
import 'package:halolang/features/call_list/application/call_list_cubit.dart';
import 'package:halolang/features/calling/application/call_cubit.dart';
import 'package:halolang/features/calling/application/call_history_deletion_coordinator.dart';
import 'package:halolang/features/calling/data/drift_call_history_repository.dart';
import 'package:halolang/features/calling/data/flutter_sound_realtime_call_audio.dart';
import 'package:halolang/features/calling/data/secure_call_history_deletion_hold_store.dart';
import 'package:halolang/features/calling/data/local_call_consent_repository.dart';
import 'package:halolang/features/calling/data/on_device_call_client.dart';
import 'package:halolang/features/calling/data/web_socket_realtime_call_client.dart';
import 'package:halolang/features/calling/domain/call_consent_repository.dart';
import 'package:halolang/features/calling/domain/call_history_deletion_hold_store.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/realtime_call_audio.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/calling/domain/text_call_api.dart';
import 'package:halolang/features/chat/application/chat_cubit.dart';
import 'package:halolang/features/chat/application/chat_data_consent.dart';
import 'package:halolang/features/chat/application/delete_chat_history_use_case.dart';
import 'package:halolang/features/chat/data/device_token_chat_authorizer.dart';
import 'package:halolang/features/chat/data/dio_ai_chat_client.dart';
import 'package:halolang/features/chat/data/dio_ai_response_reporter.dart';
import 'package:halolang/features/chat/data/external_ai_consent_gated_chat_client.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';
import 'package:halolang/features/chat/domain/ai_response_report.dart';
import 'package:halolang/features/chat/domain/chat_session_repository.dart';
import 'package:halolang/features/chat_list/application/chat_list_cubit.dart';
import 'package:halolang/features/feedback/data/dio_feedback_repository.dart';
import 'package:halolang/features/feedback/data/feedback_consent_interceptor.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/feedback/data/local_feedback_repository.dart';
import 'package:halolang/features/initial_settings/presentation/bloc/initial_settings_cubit.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:halolang/features/occupation_learning/data/dio_occupation_learning_repository.dart';
import 'package:halolang/features/occupation_learning/data/local_occupation_learning_repository.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/occupation_learning/presentation/bloc/learning_records_cubit.dart';
import 'package:halolang/features/setting/application/call_preferences_use_case.dart';
import 'package:halolang/features/setting/application/edit_profile_use_case.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/application/save_profile_use_case.dart';
import 'package:halolang/features/setting/data/device_profile_photo_picker.dart';
import 'package:halolang/features/setting/data/dio_privacy_request_gateway.dart';
import 'package:halolang/features/setting/data/dio_store_subscriptions.dart';
import 'package:halolang/features/setting/data/local_call_preferences_repository.dart';
import 'package:halolang/features/setting/data/local_profile_repository.dart';
import 'package:halolang/features/setting/data/unavailable_entitlement_repository.dart';
import 'package:halolang/features/setting/domain/call_preferences_repository.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';
import 'package:halolang/features/setting/domain/profile_photo_picker.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:halolang/features/setting/presentation/bloc/call_preferences_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/profile_cubit.dart';
import 'package:halolang/features/splash/application/resolve_startup_step_use_case.dart';
import 'package:halolang/features/splash/data/local_startup_repository.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/features/terms/application/accept_terms_use_case.dart';
import 'package:halolang/features/terms/application/load_legal_documents_use_case.dart';
import 'package:halolang/features/terms/data/asset_legal_document_repository.dart';
import 'package:halolang/features/terms/domain/legal_document_repository.dart';
import 'package:halolang/features/terms/presentation/bloc/terms_cubit.dart';
import 'package:halolang/features/tutorial/application/complete_tutorial_use_case.dart';
import 'package:halolang/features/tutorial/presentation/bloc/tutorial_cubit.dart';
import 'package:image_picker/image_picker.dart';
import 'package:in_app_purchase/in_app_purchase.dart';

/// 端末トークンの検証を省略できるローカル開発用ホスト（debug ビルドのみ）。
const localDevelopmentHosts = {'localhost', '127.0.0.1', '10.0.2.2'};
const localValidationFeedbackEntitlement = 'localValidationChatFeedback';

/// DI コンテナを組み立てる。
///
/// [localStores] は起動時に [openLocalStores] で開いたもの。省略時（テスト）は
/// [storage] の secure storage に設定を保存し、会話はメモリだけで扱う。
GetIt createDependencies({
  FlutterSecureStorage? storage,
  LocalStores? localStores,
  AssetBundle? assets,
  EntitlementRepository? entitlementRepository,
  ProfilePhotoPicker? profilePhotoPicker,
  AiChatClient? aiChatClient,
  RealtimeCallClient? realtimeCallClient,
  TextCallApi? onDeviceCallApi,
  ({SpeechInput input, SpeechOutput output}) Function()? onDeviceSpeechFactory,
  Future<({SpeechInput input, SpeechOutput output})> Function()?
  onDeviceSpeechLoader,
}) {
  final dependencies = GetIt.asNewInstance();
  final store =
      localStores?.settings ??
      SecureSettingsStore(storage ?? legacySettingsSecureStorage);
  final consent = _SessionConsent(store);
  final sessions = localStores?.chatSessions ?? InMemoryChatSessionRepository();

  const apiBaseUrl = String.fromEnvironment('API_BASE_URL');
  const qwenValidationWsUrl = String.fromEnvironment('QWEN_VALIDATION_WS_URL');
  const validationDeviceId = String.fromEnvironment(
    'LOCAL_VALIDATION_DEVICE_ID',
  );
  final apiBase = aiChatClient == null ? _apiBaseUri(apiBaseUrl) : null;
  final localValidationEnabled =
      kDebugMode &&
      const bool.fromEnvironment('ENABLE_QWEN_VALIDATION_CALLS') &&
      apiBase != null &&
      localDevelopmentHosts.contains(apiBase.host) &&
      _qwenValidationWsUri(qwenValidationWsUrl) != null &&
      RegExp(
        r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
      ).hasMatch(validationDeviceId);
  AccessTokenProvider? callTokenProvider;
  AiChatClient? remoteChatClient;
  ApiClient? feedbackApi;
  DioStoreSubscriptions? storeSubscriptions;
  OccupationSceneSource? sceneSource;
  if (apiBase != null) {
    final baseUrl = apiBase.toString().replaceFirst(RegExp(r'/+$'), '');
    Dio createDio() {
      final dio = Dio(
        BaseOptions(
          baseUrl: baseUrl,
          connectTimeout: const Duration(seconds: 10),
        ),
      );
      configureLocalApiTls(
        dio,
        const String.fromEnvironment('API_LOCAL_CA_BASE64'),
      );
      return dio;
    }

    final tokens = DeviceTokenClient(
      dio: createDio(),
      identity: localValidationEnabled
          ? _ValidationDeviceIdentity(validationDeviceId)
          : PlatformDeviceIdentity(
              storage: deviceLocalSecureStorage,
              useBlockStore: defaultTargetPlatform == TargetPlatform.android,
            ),
      attestation: _attestationFor(apiBase),
    );
    callTokenProvider = tokens;
    final apiDio = createDio();
    apiDio.interceptors.add(DeviceTokenInterceptor(tokens, apiDio));
    apiDio.interceptors.add(FeedbackConsentInterceptor(consent));
    final api = ApiClient(apiDio);
    feedbackApi = api;
    // チャットは SSE のため、認可ヘッダーを自前で付ける（Interceptor なし）。
    remoteChatClient = DioAiChatClient(
      createDio(),
      DeviceTokenChatAuthorizer(tokens),
      onUnauthorized: tokens.invalidate,
      externalAiGate: consent,
    );
    sceneSource = DioOccupationLearningRepository(api);
    dependencies
      ..registerSingleton<AccessTokenProvider>(tokens)
      ..registerSingleton<AiResponseReporter>(DioAiResponseReporter(api));
    if (const bool.fromEnvironment('ENABLE_PRIVACY_REQUESTS')) {
      dependencies.registerSingleton<PrivacyRequestGateway>(
        DioPrivacyRequestGateway(api),
      );
    }
    if (const bool.fromEnvironment('ENABLE_STORE_BILLING')) {
      final subscriptions = storeSubscriptions = DioStoreSubscriptions(
        api,
        InAppPurchase.instance,
        isApple: defaultTargetPlatform == TargetPlatform.iOS,
        supportsCommercialCalls: false,
      );
      dependencies.registerSingleton<StoreSubscriptions>(
        subscriptions,
        dispose: (_) => subscriptions.dispose(),
      );
    }
  }
  final learningDatabase = localStores?.learningDatabase;
  if (learningDatabase != null) {
    dependencies.registerSingleton<OccupationLearningRepository>(
      LocalOccupationLearningRepository(learningDatabase, scenes: sceneSource),
    );
  }
  final api = feedbackApi;
  final conversationDatabase = localStores?.conversationDatabase;
  if (const bool.fromEnvironment('ENABLE_CHAT_FEEDBACK') &&
      api != null &&
      conversationDatabase != null) {
    dependencies.registerSingleton<FeedbackRepository>(
      LocalFeedbackRepository(
        remote: DioFeedbackRepository(api, externalAiGate: consent),
        database: conversationDatabase,
        sessions: sessions,
        occupationLearning:
            dependencies.isRegistered<OccupationLearningRepository>()
            ? dependencies<OccupationLearningRepository>()
            : null,
      ),
    );
  }
  if (localStores != null) {
    dependencies.registerSingleton(
      LocalDataRetention(localStores.expiringData),
    );
  }
  final pending = localStores?.pendingCalls;
  final callConsent = LocalCallConsentRepository(
    store,
    key: 'halolang.closed_test_call_consent',
    noticeVersion: '1',
  );
  if (pending != null &&
      realtimeCallClient == null &&
      api != null &&
      callTokenProvider != null &&
      kReleaseMode &&
      defaultTargetPlatform == TargetPlatform.android &&
      const bool.fromEnvironment('ENABLE_CLOSED_TEST_CALLS')) {
    final endpoint = Uri.tryParse(
      const String.fromEnvironment('CLOSED_TEST_WSS_URL'),
    );
    if (endpoint != null) {
      try {
        // 利用権と予算はサーバー側の開始許可と中継で検証する。
        realtimeCallClient = ClosedTestCallClient(
          endpoint: endpoint,
          api: api,
          authorizer: callTokenProvider,
          store: pending.database,
          lock: pending.lock,
          canStart: () async {
            if (!await consent.allowsExternalSend()) return false;
            final current = await callConsent.hasCurrentConsent();
            return current is Success<bool> && current.value;
          },
          canContinue: () => !consent.revoked,
        );
      } on ArgumentError {
        // 接続先が不正なら通話を非表示にし、チャットと設定は利用可能にする。
      }
    }
  }
  final closedTest = realtimeCallClient is ClosedTestCallClient;
  if (closedTest) {
    consent.onWithdraw = realtimeCallClient.consentRevoked;
    // 未確定の停止・精算があれば、新規開始前に同じ排他下で照会する。
    dependencies.registerSingleton(realtimeCallClient.recoverPending());
  }
  final onDeviceCallsEnabled =
      !closedTest &&
      kDebugMode &&
      onDeviceCallApi != null &&
      (onDeviceSpeechFactory != null || onDeviceSpeechLoader != null);
  final qwenValidationEndpoint =
      !closedTest &&
          kDebugMode &&
          const bool.fromEnvironment('ENABLE_QWEN_VALIDATION_CALLS')
      ? _qwenValidationWsUri(qwenValidationWsUrl)
      : null;
  final qwenValidationClient =
      qwenValidationEndpoint == null || callTokenProvider == null
      ? null
      : WebSocketRealtimeCallClient(
          endpoint: qwenValidationEndpoint,
          authorizer: callTokenProvider,
          localCaBase64: const String.fromEnvironment('API_LOCAL_CA_BASE64'),
        );
  final localValidationEntitlement =
      localValidationEnabled && feedbackApi != null
      ? LocalValidationCallEntitlement(feedbackApi)
      : null;
  final validationEntitlement = closedTest && api != null
      ? FetchEntitlementUseCase(ClosedTestCallEntitlement(api))
      : localValidationEntitlement != null
      ? FetchEntitlementUseCase(localValidationEntitlement)
      : null;
  if (localValidationEnabled &&
      const bool.fromEnvironment('ENABLE_CHAT_FEEDBACK') &&
      feedbackApi != null) {
    dependencies.registerSingleton<FetchEntitlementUseCase>(
      FetchEntitlementUseCase(LocalValidationFeedbackEntitlement(feedbackApi)),
      instanceName: localValidationFeedbackEntitlement,
    );
  }
  dependencies
    ..registerSingleton<ExternalAiSendGate>(consent)
    ..registerSingleton<OnDeviceCallAvailability>(
      OnDeviceCallAvailability(onDeviceCallsEnabled),
    )
    ..registerSingleton<StartupRepository>(LocalStartupRepository(store))
    ..registerSingleton<ProfileRepository>(LocalProfileRepository(store))
    ..registerSingleton<CallPreferencesRepository>(
      LocalCallPreferencesRepository(store),
    )
    ..registerSingleton<CallConsentRepository>(
      closedTest
          ? callConsent
          : !onDeviceCallsEnabled && qwenValidationClient != null
          ? LocalCallConsentRepository(
              store,
              key: 'halolang.qwen_validation_call_consent',
              noticeVersion: '2',
            )
          : LocalCallConsentRepository(store),
    )
    ..registerSingleton<ProfilePhotoPicker>(
      profilePhotoPicker ?? DeviceProfilePhotoPicker(ImagePicker()),
    )
    ..registerSingleton<LegalDocumentRepository>(
      AssetLegalDocumentRepository(assets ?? rootBundle),
    )
    ..registerSingleton<EntitlementRepository>(
      entitlementRepository ??
          (const bool.fromEnvironment('ENABLE_ALL_PLAN_VALIDATION')
              ? localValidationEntitlement
              : null) ??
          storeSubscriptions ??
          (api == null ? null : DioEntitlementRepository(api)) ??
          const UnavailableEntitlementRepository(),
    )
    ..registerSingleton<AiChatClient>(
      aiChatClient ??
          (remoteChatClient == null
              ? null
              : ExternalAiConsentGatedChatClient(remoteChatClient, consent)) ??
          const UnavailableAiChatClient(),
    )
    ..registerSingleton<RealtimeCallClient>(
      realtimeCallClient ??
          qwenValidationClient ??
          const UnavailableRealtimeCallClient(),
    )
    ..registerFactory<RealtimeCallAudio>(FlutterSoundRealtimeCallAudio.new)
    ..registerSingleton<ChatSessionRepository>(sessions)
    ..registerSingleton<CallHistoryDeletionHoldStore>(
      const SecureCallHistoryDeletionHoldStore(),
    )
    ..registerSingleton<CallHistoryDeletionCoordinator>(
      CallHistoryDeletionCoordinator(
        dependencies<CallHistoryDeletionHoldStore>(),
      ),
    )
    ..registerFactory(
      () => DeleteChatHistoryUseCase(
        dependencies<ChatSessionRepository>(),
        callHistoryDeletionCoordinator:
            dependencies<CallHistoryDeletionCoordinator>(),
      ),
    )
    ..registerFactory(
      () => ResolveStartupStepUseCase(
        dependencies<StartupRepository>(),
        dependencies<ProfileRepository>(),
        consent,
      ),
    )
    ..registerFactory(
      () => CompleteTutorialUseCase(dependencies<StartupRepository>()),
    )
    ..registerFactory(
      () => LoadLegalDocumentsUseCase(dependencies<LegalDocumentRepository>()),
    )
    ..registerFactory(
      () => AcceptTermsUseCase(dependencies<StartupRepository>()),
    )
    ..registerFactory(
      () => SaveProfileUseCase(dependencies<ProfileRepository>()),
    )
    ..registerFactory(
      () => LoadProfileUseCase(dependencies<ProfileRepository>()),
    )
    ..registerFactory(
      () => EditProfileUseCase(dependencies<ProfileRepository>()),
    )
    ..registerFactory(
      () => FetchEntitlementUseCase(dependencies<EntitlementRepository>()),
    )
    ..registerFactory(
      () => CallPreferencesUseCase(dependencies<CallPreferencesRepository>()),
    )
    ..registerFactoryParam<ChatCubit, String?, void>(
      (conversationId, _) => ChatCubit(
        dependencies<AiChatClient>(),
        dependencies<LoadProfileUseCase>(),
        dependencies<ChatSessionRepository>(),
        conversationId: conversationId,
        fetchEntitlement: dependencies<FetchEntitlementUseCase>(),
        dataConsent: ChatDataConsent(store),
        occupationLearning:
            dependencies.isRegistered<OccupationLearningRepository>()
            ? dependencies<OccupationLearningRepository>()
            : null,
      ),
    )
    ..registerFactory(
      () => LearningRecordsCubit(dependencies<OccupationLearningRepository>()),
    )
    ..registerFactory(
      () => ChatListCubit(
        dependencies<ChatSessionRepository>(),
        dependencies<FetchEntitlementUseCase>(),
      ),
    )
    ..registerFactory(
      () => CallListCubit(
        dependencies<LoadProfileUseCase>(),
        validationEntitlement ?? dependencies<FetchEntitlementUseCase>(),
      ),
    )
    ..registerFactory(() {
      // 端末内音声での通話検証（debug ビルドで明示した場合のみ）。
      final api = onDeviceCallApi;
      final loader = onDeviceSpeechLoader;
      final speech = onDeviceCallsEnabled && loader == null
          ? onDeviceSpeechFactory?.call()
          : null;
      final onDeviceClient = !onDeviceCallsEnabled || api == null
          ? null
          : loader != null
          ? OnDeviceCallClient.lazy(api, loader)
          : speech != null
          ? OnDeviceCallClient(api, speech.input, speech.output)
          : null;
      return CallCubit(
        onDeviceClient ?? dependencies<RealtimeCallClient>(),
        dependencies<LoadProfileUseCase>(),
        closedTest || onDeviceCallsEnabled || qwenValidationClient != null
            ? FlutterSoundRealtimeCallAudio(recordSampleRate: 16000)
            : dependencies<RealtimeCallAudio>(),
        historyRepository:
            conversationDatabase != null &&
                (closedTest ||
                    onDeviceClient != null ||
                    qwenValidationClient != null)
            ? DriftCallHistoryRepository(conversationDatabase)
            : null,
        historyDeletionCoordinator:
            dependencies<CallHistoryDeletionCoordinator>(),
        usesOnDeviceSpeech: onDeviceCallsEnabled,
        usesClosedTestCalls: closedTest,
        usesQwenValidation:
            !onDeviceCallsEnabled && qwenValidationClient != null,
        consentRepository: dependencies<CallConsentRepository>(),
        externalAiGate:
            closedTest || onDeviceClient != null || qwenValidationClient != null
            ? consent
            : null,
        callPreferences: dependencies<CallPreferencesUseCase>(),
        feedbackRepository:
            (!localValidationEnabled || qwenValidationClient != null) &&
                dependencies.isRegistered<FeedbackRepository>()
            ? dependencies<FeedbackRepository>()
            : null,
        fetchEntitlement:
            validationEntitlement ?? dependencies<FetchEntitlementUseCase>(),
      );
    })
    ..registerFactory(
      () => StartupBloc(dependencies<ResolveStartupStepUseCase>()),
    )
    ..registerFactory(
      () => TutorialCubit(dependencies<CompleteTutorialUseCase>()),
    )
    ..registerFactory(
      () => TermsCubit(
        dependencies<LoadLegalDocumentsUseCase>(),
        dependencies<AcceptTermsUseCase>(),
      ),
    )
    ..registerFactory(() => ExternalAiConsentCubit(consent))
    ..registerFactory(
      () => InitialSettingsCubit(dependencies<SaveProfileUseCase>()),
    )
    ..registerFactory(
      () => EntitlementCubit(dependencies<FetchEntitlementUseCase>()),
    )
    ..registerFactory(
      () => ProfileCubit(
        dependencies<LoadProfileUseCase>(),
        dependencies<EditProfileUseCase>(),
        dependencies<ProfilePhotoPicker>(),
      ),
    )
    ..registerFactory(
      () => CallPreferencesCubit(dependencies<CallPreferencesUseCase>()),
    );
  return dependencies;
}

/// 撤回操作の開始時点で音声の送受信を止め、保存失敗時にも再開しない。
class _SessionConsent extends ExternalAiConsent {
  _SessionConsent(super.store);

  bool revoked = false;
  bool _confirmedInSession = false;
  void Function()? onWithdraw;
  int _revision = 0;
  Future<void> _writeTail = Future<void>.value();

  Future<Result<void>> _write(Future<Result<void>> Function() operation) {
    final result = _writeTail.then((_) => operation());
    _writeTail = result.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return result;
  }

  @override
  Future<bool> allowsExternalSend() async =>
      !revoked && await super.allowsExternalSend() && !revoked;

  @override
  Future<Result<ExternalAiConsentStatus>> status() async {
    final result = await super.status();
    if (result is Success<ExternalAiConsentStatus> &&
        result.value == ExternalAiConsentStatus.accepted) {
      if (revoked) return const Failure(FailureKind.storage);
      if (!_confirmedInSession) {
        return const Success(ExternalAiConsentStatus.reconsentRequired);
      }
    }
    return result;
  }

  @override
  Future<Result<void>> declineCurrentNotice() {
    _revision++;
    revoked = true;
    _confirmedInSession = false;
    onWithdraw?.call();
    return _write(super.declineCurrentNotice);
  }

  @override
  Future<Result<void>> acceptCurrentNotice() async {
    final revision = ++_revision;
    final result = await _write(super.acceptCurrentNotice);
    if (result is Success<void>) {
      if (revision != _revision) return const Failure(FailureKind.unavailable);
      _confirmedInSession = true;
      revoked = false;
    }
    return result;
  }
}

class _ValidationDeviceIdentity implements DeviceIdentity {
  const _ValidationDeviceIdentity(this.id);

  final String id;

  @override
  Future<String> loadDeviceId() async => id;
}

/// iOS / Android のみ。debug ビルドのローカル開発ホストだけ端末証明を省略する。
DeviceAttestation _attestationFor(Uri apiBase) {
  if (kDebugMode && localDevelopmentHosts.contains(apiBase.host)) {
    return const LocalDevelopmentAttestation();
  }
  if (defaultTargetPlatform == TargetPlatform.iOS) {
    return IosAppAttestation(storage: deviceLocalSecureStorage);
  }
  return const AndroidPlayIntegrity(
    cloudProjectNumber: String.fromEnvironment(
      'PLAY_INTEGRITY_CLOUD_PROJECT_NUMBER',
    ),
  );
}

/// `API_BASE_URL` を検証する。HTTPS 以外・不正な値・非対応プラットフォームは null。
Uri? _apiBaseUri(String value) {
  if (kIsWeb ||
      (defaultTargetPlatform != TargetPlatform.android &&
          defaultTargetPlatform != TargetPlatform.iOS)) {
    return null;
  }
  final uri = Uri.tryParse(value);
  if (uri == null ||
      uri.scheme != 'https' ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment) {
    return null;
  }
  // リリースビルドではローカル開発ホストに接続しない。
  if (!kDebugMode && localDevelopmentHosts.contains(uri.host)) return null;
  return uri;
}

Uri? _qwenValidationWsUri(String value) {
  final uri = Uri.tryParse(value);
  if (uri == null ||
      uri.scheme != 'wss' ||
      !localDevelopmentHosts.contains(uri.host) ||
      uri.path != '/v1/validation/qwen-call' ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment) {
    return null;
  }
  return uri;
}
