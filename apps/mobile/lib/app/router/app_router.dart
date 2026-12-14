import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:get_it/get_it.dart';
import 'package:go_router/go_router.dart';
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
import 'package:halolang/features/setting/presentation/pages/contact_screen.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/occupation_learning/presentation/bloc/learning_records_cubit.dart';
import 'package:halolang/features/occupation_learning/presentation/pages/learning_records_screen.dart';
import 'package:halolang/features/setting/domain/contact_gateway.dart';
import 'package:halolang/features/setting/domain/store_subscriptions.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/presentation/pages/profile_screen.dart';
import 'package:halolang/features/setting/presentation/pages/setting_screen.dart';
import 'package:halolang/features/setting/presentation/pages/subscription_screen.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/feedback/presentation/pages/feedback_screen.dart';
import 'package:halolang/features/splash/domain/startup_repository.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/features/splash/presentation/pages/splash_screen.dart';
import 'package:halolang/features/terms/presentation/bloc/terms_cubit.dart';
import 'package:halolang/features/terms/presentation/pages/terms_screen.dart';
import 'package:halolang/features/tutorial/presentation/bloc/tutorial_cubit.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_read_only_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';

String startupLocation(StartupState state) => switch (state) {
  StartupInitializing() => '/splash',
  StartupFailure() => '/error',
  StartupResolved(:final step) => switch (step) {
    StartupStep.tutorial => '/tutorial',
    StartupStep.terms => '/terms',
    StartupStep.initialSettings => '/initial-settings',
    StartupStep.home => '/home',
  },
};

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
        fetchEntitlement: dependencies<FetchEntitlementUseCase>(),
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
          showContact: dependencies.isRegistered<ContactGateway>(),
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
    if (dependencies.isRegistered<ContactGateway>())
      GoRoute(
        path: '/setting/contact',
        builder: (context, state) =>
            ContactScreen(gateway: dependencies<ContactGateway>()),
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
            fetchEntitlement: dependencies<FetchEntitlementUseCase>(),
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
