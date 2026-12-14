import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/app/mock/mock_theme.dart';
import 'package:halolang/features/calendar/presentation/pages/mock_calendar_screen.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';
import 'package:halolang/features/call_list/presentation/pages/mock_call_list_screen.dart';
import 'package:halolang/features/calling/presentation/pages/mock_calling_screen.dart';
import 'package:halolang/features/chat/presentation/pages/mock_chat_screen.dart';
import 'package:halolang/features/chat_list/presentation/pages/mock_chat_list_screen.dart';
import 'package:halolang/features/error/presentation/pages/mock_error_screen.dart';
import 'package:halolang/features/feedback/presentation/pages/mock_feedback_screen.dart';
import 'package:halolang/features/home/presentation/pages/mock_home_screen.dart';
import 'package:halolang/features/initial_settings/presentation/pages/mock_initial_settings_screen.dart';
import 'package:halolang/features/setting/presentation/pages/mock_contact_screen.dart';
import 'package:halolang/features/setting/presentation/pages/mock_legal_screen.dart';
import 'package:halolang/features/setting/presentation/pages/mock_profile_screen.dart';
import 'package:halolang/features/setting/presentation/pages/mock_setting_screen.dart';
import 'package:halolang/features/setting/presentation/pages/mock_subscription_screen.dart';
import 'package:halolang/features/splash/presentation/pages/mock_splash_screen.dart';
import 'package:halolang/features/terms/presentation/pages/mock_terms_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/mock_tutorial_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';

class MockApp extends StatefulWidget {
  const MockApp({this.initialLocation = '/home', this.locale, super.key});

  final String initialLocation;
  final Locale? locale;

  @override
  State<MockApp> createState() => _MockAppState();
}

class _MockAppState extends State<MockApp> {
  late final GoRouter _router;
  Locale? _locale;

  @override
  void initState() {
    super.initState();
    _locale = widget.locale;
    _router = GoRouter(
      initialLocation: widget.initialLocation,
      routes: [
        ShellRoute(
          builder: (context, state, child) => _buildPreview(context, child),
          routes: [
            GoRoute(path: '/', redirect: (context, state) => '/home'),
            GoRoute(
              path: '/home',
              builder: (context, state) => const MockHomeScreen(),
            ),
            GoRoute(
              path: '/splash',
              builder: (context, state) => const MockSplashScreen(),
            ),
            GoRoute(
              path: '/tutorial',
              builder: (context, state) => MockTutorialScreen(
                readOnly: state.uri.queryParameters['read-only'] == 'true',
              ),
            ),
            GoRoute(
              path: '/terms',
              builder: (context, state) => MockTermsScreen(
                readOnly: state.uri.queryParameters['read-only'] == 'true',
              ),
            ),
            GoRoute(
              path: '/initial-settings',
              builder: (context, state) => const MockInitialSettingsScreen(),
            ),
            GoRoute(
              path: '/chats',
              builder: (context, state) => const MockChatListScreen(),
            ),
            GoRoute(
              path: '/chat',
              builder: (context, state) => MockChatScreen(
                language: _language(state),
                mode: _mode(state),
                female: state.uri.queryParameters['female'] == 'true',
              ),
            ),
            GoRoute(
              path: '/calls',
              builder: (context, state) => const MockCallListScreen(),
            ),
            GoRoute(
              path: '/calendar',
              builder: (context, state) => const MockCalendarScreen(),
            ),
            GoRoute(
              path: '/calling',
              builder: (context, state) => MockCallingScreen(
                language: _language(state),
                mode: _mode(state),
                female: state.uri.queryParameters['female'] == 'true',
              ),
            ),
            GoRoute(
              path: '/settings',
              builder: (context, state) => const MockSettingScreen(),
            ),
            GoRoute(
              path: '/profile',
              builder: (context, state) => const MockProfileScreen(),
            ),
            GoRoute(
              path: '/plans',
              builder: (context, state) => const MockSubscriptionScreen(),
              routes: [
                GoRoute(
                  path: ':plan',
                  builder: (context, state) {
                    final plan = MockPlan.values
                        .where(
                          (plan) => plan.name == state.pathParameters['plan'],
                        )
                        .firstOrNull;
                    return plan == null
                        ? const MockErrorScreen()
                        : MockPlanDetailScreen(plan: plan);
                  },
                ),
              ],
            ),
            GoRoute(
              path: '/legal',
              builder: (context, state) => const MockLegalScreen(),
            ),
            GoRoute(
              path: '/contact',
              builder: (context, state) => const MockContactScreen(),
            ),
            GoRoute(
              path: '/feedback',
              builder: (context, state) => const MockFeedbackScreen(),
            ),
            GoRoute(
              path: '/error',
              builder: (context, state) => const MockErrorScreen(),
            ),
          ],
        ),
      ],
      errorBuilder: (context, state) => const MockErrorScreen(),
    );
  }

  LearningLanguage _language(GoRouterState state) =>
      LearningLanguage.values
          .where((value) => value.name == state.uri.queryParameters['language'])
          .firstOrNull ??
      LearningLanguage.en;

  ConversationMode _mode(GoRouterState state) =>
      ConversationMode.values
          .where((value) => value.name == state.uri.queryParameters['mode'])
          .firstOrNull ??
      ConversationMode.daily;

  @override
  void dispose() {
    _router.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => MaterialApp.router(
    debugShowCheckedModeBanner: false,
    theme: MockTheme.light,
    locale: _locale,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    localeListResolutionCallback: (locales, supported) {
      for (final locale in locales ?? <Locale>[]) {
        if (['ja', 'en', 'ko'].contains(locale.languageCode)) {
          return Locale(locale.languageCode);
        }
        if (locale.languageCode == 'zh' &&
            locale.scriptCode != 'Hant' &&
            !['TW', 'HK', 'MO'].contains(locale.countryCode)) {
          return const Locale.fromSubtags(
            languageCode: 'zh',
            scriptCode: 'Hans',
          );
        }
      }
      return const Locale('en');
    },
    routerConfig: _router,
    builder: (context, child) => ColoredBox(
      color: Theme.of(context).colorScheme.surfaceContainerHighest,
      child: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 480),
          child: CompactLayout(child: child ?? const SizedBox.shrink()),
        ),
      ),
    ),
  );

  Widget _buildPreview(BuildContext context, Widget child) => Column(
    children: [
      Material(
        color: Theme.of(context).colorScheme.primaryContainer,
        child: SafeArea(
          bottom: false,
          child: Row(
            children: [
              const SizedBox(width: 12),
              Expanded(
                child: Text(
                  context.l10n.mockPreview,
                  style: Theme.of(context).textTheme.labelSmall,
                ),
              ),
              PopupMenuButton<Locale>(
                tooltip: context.l10n.mockPreviewLanguage,
                icon: const Icon(Icons.translate_rounded, size: 20),
                onSelected: (locale) => setState(() => _locale = locale),
                itemBuilder: (context) => [
                  PopupMenuItem(
                    value: const Locale('ja'),
                    child: Text(context.l10n.mockJapanese),
                  ),
                  PopupMenuItem(
                    value: const Locale('en'),
                    child: Text(context.l10n.mockEnglish),
                  ),
                  PopupMenuItem(
                    value: const Locale.fromSubtags(
                      languageCode: 'zh',
                      scriptCode: 'Hans',
                    ),
                    child: Text(context.l10n.mockChinese),
                  ),
                  PopupMenuItem(
                    value: const Locale('ko'),
                    child: Text(context.l10n.mockKorean),
                  ),
                ],
              ),
              PopupMenuButton<String>(
                tooltip: context.l10n.mockScreenList,
                icon: const Icon(Icons.grid_view_rounded, size: 20),
                onSelected: _router.go,
                itemBuilder: (context) {
                  final l10n = context.l10n;
                  final screens = [
                    ('000', l10n.mockSplash, '/splash'),
                    ('010', l10n.mockTutorial, '/tutorial'),
                    ('020', l10n.mockLegalTitle, '/terms'),
                    ('030', l10n.mockInitialSettings, '/initial-settings'),
                    ('040', l10n.mockHome, '/home'),
                    ('050', l10n.mockChat, '/chats'),
                    ('060', l10n.mockStartChat, '/chat'),
                    ('070', l10n.mockCalls, '/calls'),
                    ('075', l10n.calendarTitle, '/calendar'),
                    ('080', l10n.mockStartCall, '/calling'),
                    ('090', l10n.mockSettings, '/settings'),
                    ('091', l10n.mockProfile, '/profile'),
                    ('092', l10n.mockSubscription, '/plans'),
                    ('093', l10n.mockCommercialLaw, '/legal'),
                    ('094', l10n.mockContact, '/contact'),
                    ('095', l10n.mockPlanDetail, '/plans/premium'),
                    ('100', l10n.mockFeedback, '/feedback'),
                    ('ERR', l10n.mockErrorTitle, '/error'),
                  ];
                  return [
                    for (final screen in screens)
                      PopupMenuItem(
                        value: screen.$3,
                        child: Text('${screen.$1}  ${screen.$2}'),
                      ),
                  ];
                },
              ),
            ],
          ),
        ),
      ),
      Expanded(
        child: MediaQuery.removePadding(
          context: context,
          removeTop: true,
          child: child,
        ),
      ),
    ],
  );
}
