import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:get_it/get_it.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/di/dependencies.dart'
    show localValidationFeedbackEntitlement;
import 'package:halolang/features/error/presentation/pages/feature_unavailable_screen.dart';
import 'package:halolang/features/error/presentation/pages/startup_error_screen.dart';
import 'package:halolang/features/chat/application/chat_cubit.dart';
import 'package:halolang/features/chat/application/delete_chat_history_use_case.dart';
import 'package:halolang/features/chat/domain/ai_response_report.dart';
import 'package:halolang/features/chat/presentation/pages/chat_screen.dart';
import 'package:halolang/features/calling/application/call_cubit.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/presentation/pages/call_screen.dart';
import 'package:halolang/features/call_list/application/call_list_cubit.dart';
import 'package:halolang/features/call_list/presentation/pages/call_list_screen.dart';
import 'package:halolang/features/calendar/presentation/pages/calendar_screen.dart';
import 'package:halolang/features/chat_list/application/chat_list_cubit.dart';
import 'package:halolang/features/chat_list/presentation/pages/chat_list_screen.dart';
import 'package:halolang/features/home/presentation/pages/home_screen.dart';
import 'package:halolang/features/initial_settings/presentation/bloc/initial_settings_cubit.dart';
import 'package:halolang/features/initial_settings/presentation/pages/initial_settings_screen.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/call_preferences_cubit.dart';
import 'package:halolang/features/setting/presentation/bloc/profile_cubit.dart';
import 'package:halolang/features/setting/data/external_contact_form.dart';
import 'package:halolang/features/setting/presentation/pages/support_email_screen.dart';
import 'package:halolang/features/setting/presentation/pages/privacy_request_screen.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/occupation_learning/presentation/bloc/learning_records_cubit.dart';
import 'package:halolang/features/occupation_learning/presentation/pages/learning_records_screen.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/presentation/pages/profile_screen.dart';
import 'package:halolang/features/setting/presentation/pages/setting_screen.dart';
import 'package:halolang/features/setting/presentation/pages/external_ai_consent_settings_screen.dart';
import 'package:halolang/features/setting/presentation/pages/subscription_screen.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/feedback/presentation/pages/feedback_screen.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/features/splash/presentation/pages/splash_screen.dart';
import 'package:halolang/features/terms/presentation/bloc/external_ai_consent_cubit.dart';
import 'package:halolang/features/terms/presentation/bloc/terms_cubit.dart';
import 'package:halolang/features/terms/presentation/pages/external_ai_consent_screen.dart';
import 'package:halolang/features/terms/presentation/pages/terms_screen.dart';
import 'package:halolang/features/tutorial/presentation/bloc/tutorial_cubit.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_read_only_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';

FetchEntitlementUseCase _feedbackEntitlement(GetIt dependencies) =>
    dependencies.isRegistered<FetchEntitlementUseCase>(
      instanceName: localValidationFeedbackEntitlement,
    )
    ? dependencies<FetchEntitlementUseCase>(
        instanceName: localValidationFeedbackEntitlement,
      )
    : dependencies<FetchEntitlementUseCase>();

String startupLocation(StartupState state) => switch (state) {
  StartupInitializing() => '/splash',
  StartupFailure() => '/error',
  StartupResolved(:final step) => switch (step) {
    StartupStep.tutorial => '/tutorial',
    StartupStep.terms => '/terms',
    StartupStep.externalAiConsent => '/external-ai-consent',
    StartupStep.initialSettings => '/initial-settings',
    StartupStep.home => '/home',
  },
};

const _supportEmail = String.fromEnvironment('PUBLIC_SUPPORT_EMAIL');
bool get _showSupportEmail =>
    const bool.fromEnvironment('PUBLIC_SUPPORT_EMAIL_VERIFIED') &&
    SupportEmailScreen.isValid(_supportEmail);

GoRouter createAppRouter(GetIt dependencies, StartupBloc startup) => GoRouter(
  initialLocation: '/splash',
  redirect: (context, state) {
    final requiredPath = startupLocation(startup.state);
    if (requiredPath != '/home') {
      return state.uri.path == requiredPath ? null : requiredPath;
    }
    return [
          '/',
          '/splash',
          '/error',
          '/tutorial',
          '/terms',
          '/external-ai-consent',
          '/initial-settings',
        ].contains(state.uri.path)
        ? '/home'
        : null;
  },
  routes: [
    GoRoute(path: '/', redirect: (context, state) => '/splash'),
    GoRoute(path: '/splash', builder: (context, state) => const SplashScreen()),
    GoRoute(
      path: '/error',
      builder: (context, state) => const StartupErrorScreen(),
    ),
    GoRoute(
      path: '/tutorial',
      builder: (context, state) => BlocProvider(
        create: (_) => dependencies<TutorialCubit>(),
        child: const TutorialScreen(),
      ),
    ),
    GoRoute(
      path: '/terms',
      builder: (context, state) => BlocProvider(
        create: (_) => dependencies<TermsCubit>(),
        child: const TermsScreen(),
      ),
    ),
    GoRoute(
      path: '/external-ai-consent',
      builder: (context, state) => BlocProvider(
        create: (_) => dependencies<ExternalAiConsentCubit>(),
        child: const ExternalAiConsentScreen(),
      ),
    ),
    GoRoute(
      path: '/external-ai-consent-review',
      builder: (context, state) => BlocProvider(
        create: (_) => dependencies<ExternalAiConsentCubit>(),
        child: const ExternalAiConsentScreen(review: true),
      ),
    ),
    GoRoute(
      path: '/initial-settings',
      builder: (context, state) => MultiBlocProvider(
        providers: [
          BlocProvider(create: (_) => dependencies<InitialSettingsCubit>()),
          BlocProvider(
            create: (_) => dependencies<EntitlementCubit>()..refresh(),
          ),
        ],
        child: const InitialSettingsScreen(),
      ),
    ),
    GoRoute(
      path: '/home',
      builder: (context, state) =>
          HomeScreen(showCalls: _canCall(dependencies)),
    ),
    GoRoute(
      path: '/chats',
      builder: (context, state) => BlocProvider(
        create: (_) => dependencies<ChatListCubit>()..load(),
        child: ChatListScreen(showCalls: _canCall(dependencies)),
      ),
    ),
    GoRoute(
      path: '/calendar',
      builder: (context, state) => CalendarScreen(
        repository: dependencies.isRegistered<FeedbackRepository>()
            ? dependencies<FeedbackRepository>()
            : null,
        fetchEntitlement: _feedbackEntitlement(dependencies),
        showCalls: _canCall(dependencies),
      ),
    ),
    if (_canCall(dependencies))
      GoRoute(
        path: '/calls',
        builder: (context, state) => BlocProvider(
          create: (_) => dependencies<CallListCubit>()..load(),
          child: const CallListScreen(),
        ),
      ),
    if (_canCall(dependencies))
      GoRoute(
        path: '/calls/selected',
        builder: (context, state) {
          final selection = state.extra;
          if (selection is! CallSelection) {
            return FeatureUnavailableScreen(
              title: AppLocalizations.of(context).videoCallTitle,
            );
          }
          return BlocProvider(
            create: (_) => dependencies<CallCubit>(),
            child: CallScreen(selection: selection),
          );
        },
      ),
    if (_canCall(dependencies))
      GoRoute(
        path: '/calls/random',
        builder: (context, state) => BlocProvider(
          create: (_) => dependencies<CallCubit>(),
          child: const CallScreen(),
        ),
      ),
    GoRoute(
      path: '/setting',
      builder: (context, state) => MultiBlocProvider(
        providers: [
          BlocProvider(create: (_) => dependencies<ProfileCubit>()..load()),
          BlocProvider(
            create: (_) => dependencies<EntitlementCubit>()..refresh(),
          ),
          BlocProvider(
            create: (_) => dependencies<CallPreferencesCubit>()..load(),
          ),
        ],
        child: SettingScreen(
          deleteChatHistory: dependencies<DeleteChatHistoryUseCase>(),
          showContact:
              _showSupportEmail ||
              dependencies.isRegistered<PrivacyRequestGateway>(),
          showLearningRecords: dependencies
              .isRegistered<OccupationLearningRepository>(),
          showCalls: _canCall(dependencies),
        ),
      ),
    ),
    if (dependencies.isRegistered<OccupationLearningRepository>())
      GoRoute(
        path: '/setting/learning-records',
        builder: (context, state) => BlocProvider(
          create: (_) => dependencies<LearningRecordsCubit>()..load(),
          child: const LearningRecordsScreen(),
        ),
      ),
    if (_showSupportEmail)
      GoRoute(
        path: '/setting/contact',
        builder: (context, state) => SupportEmailScreen(email: _supportEmail),
      )
    else if (dependencies.isRegistered<PrivacyRequestGateway>())
      GoRoute(
        path: '/setting/contact',
        builder: (context, state) {
          final l10n = AppLocalizations.of(context);
          return PrivacyRequestScreen(
            gateway: dependencies<PrivacyRequestGateway>(),
            openForm: () => openExternalContactForm(
              const String.fromEnvironment('CONTACT_FORM_URL'),
            ),
            text: PrivacyRequestText(
              title: l10n.privacyRequestTitle,
              instructions: l10n.privacyRequestInstructions,
              openForm: l10n.privacyRequestOpenForm,
              issueCode: l10n.privacyRequestIssueCode,
              codeInstructions: l10n.privacyRequestCodeInstructions,
              caseNumber: l10n.privacyRequestCaseNumber,
              requestCode: l10n.privacyRequestCode,
              confirm: l10n.privacyRequestConfirm,
              confirmed: l10n.privacyRequestConfirmed,
              failure: (failure) => switch (failure) {
                PrivacyRequestFailure.invalid => l10n.privacyRequestInvalid,
                PrivacyRequestFailure.authentication =>
                  l10n.privacyRequestAuthentication,
                PrivacyRequestFailure.rateLimited =>
                  l10n.privacyRequestRateLimited,
                PrivacyRequestFailure.conflict => l10n.privacyRequestConflict,
                PrivacyRequestFailure.unavailable =>
                  l10n.privacyRequestUnavailable,
              },
            ),
          );
        },
      ),
    GoRoute(
      path: '/setting/subscription',
      builder: (context, state) => SubscriptionScreen(
        subscriptions: dependencies.isRegistered<StoreSubscriptions>()
            ? dependencies<StoreSubscriptions>()
            : null,
        fetchEntitlement: dependencies<FetchEntitlementUseCase>(),
      ),
    ),
    GoRoute(
      path: '/setting/profile',
      builder: (context, state) => MultiBlocProvider(
        providers: [
          BlocProvider(
            create: (_) =>
                dependencies<ProfileCubit>()..load(recoverPhoto: true),
          ),
          BlocProvider(
            create: (_) => dependencies<EntitlementCubit>()..refresh(),
          ),
        ],
        child: const ProfileScreen(),
      ),
    ),
    GoRoute(
      path: '/setting/tutorial',
      builder: (context, state) => const TutorialReadOnlyScreen(),
    ),
    GoRoute(
      path: '/setting/legal',
      builder: (context, state) => BlocProvider(
        create: (_) => dependencies<TermsCubit>(),
        child: const TermsScreen(readOnly: true),
      ),
    ),
    GoRoute(
      path: '/setting/external-ai-consent',
      builder: (context, state) => BlocProvider(
        create: (_) => dependencies<ExternalAiConsentCubit>()..loadStatus(),
        child: const ExternalAiConsentSettingsScreen(),
      ),
    ),
    GoRoute(
      path: '/chats/new',
      builder: (context, state) => _chatRoute(dependencies),
    ),
    if (dependencies.isRegistered<FeedbackRepository>())
      GoRoute(
        path: '/chats/:conversationId/feedback',
        builder: (context, state) {
          final id = state.pathParameters['conversationId'];
          if (id == null) {
            return FeatureUnavailableScreen(
              title: AppLocalizations.of(context).mockFeedback,
            );
          }
          return FeedbackScreen(
            key: ValueKey(id),
            repository: dependencies<FeedbackRepository>(),
            fetchEntitlement: _feedbackEntitlement(dependencies),
            conversationId: id,
          );
        },
      ),
    GoRoute(
      path: '/chats/:conversationId',
      builder: (context, state) => _chatRoute(
        dependencies,
        conversationId: state.pathParameters['conversationId'],
      ),
    ),
  ],
  errorBuilder: (context, state) =>
      FeatureUnavailableScreen(title: AppLocalizations.of(context).appTitle),
);

Widget _chatRoute(GetIt dependencies, {String? conversationId}) => BlocProvider(
  create: (_) => dependencies<ChatCubit>(param1: conversationId)..loadProfile(),
  child: ChatScreen(
    // 会話履歴は端末内だけに保存する（サーバーは会話文脈を保持しない）。
    storesContextOnServer: false,
    showFeedback: dependencies.isRegistered<FeedbackRepository>(),
    reportResponse: dependencies.isRegistered<AiResponseReporter>()
        ? dependencies<AiResponseReporter>().report
        : null,
  ),
);

bool _canCall(GetIt dependencies) =>
    dependencies<OnDeviceCallAvailability>().enabled ||
    dependencies<RealtimeCallClient>() is! UnavailableRealtimeCallClient;
