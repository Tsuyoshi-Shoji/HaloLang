import 'dart:ui' as ui;

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/mock/mock_navigation.dart';
import 'package:halolang/app/theme/app_theme.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';
import 'package:halolang/features/home/presentation/pages/home_screen.dart';
import 'package:halolang/features/home/presentation/pages/mock_home_screen.dart';
import 'package:halolang/features/initial_settings/presentation/bloc/initial_settings_cubit.dart';
import 'package:halolang/features/initial_settings/presentation/pages/initial_settings_screen.dart';
import 'package:halolang/features/initial_settings/presentation/pages/mock_initial_settings_screen.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/application/save_profile_use_case.dart';
import 'package:halolang/features/setting/presentation/bloc/entitlement_cubit.dart';
import 'package:halolang/features/splash/presentation/pages/mock_splash_screen.dart';
import 'package:halolang/features/splash/presentation/pages/splash_screen.dart';
import 'package:halolang/features/terms/application/accept_terms_use_case.dart';
import 'package:halolang/features/terms/application/load_legal_documents_use_case.dart';
import 'package:halolang/features/terms/domain/legal_documents.dart';
import 'package:halolang/features/terms/presentation/bloc/terms_cubit.dart';
import 'package:halolang/features/terms/presentation/pages/mock_terms_screen.dart';
import 'package:halolang/features/terms/presentation/pages/terms_screen.dart';
import 'package:halolang/features/tutorial/application/complete_tutorial_use_case.dart';
import 'package:halolang/features/tutorial/presentation/bloc/tutorial_cubit.dart';
import 'package:halolang/features/tutorial/presentation/pages/mock_tutorial_screen.dart';
import 'package:halolang/features/tutorial/presentation/pages/tutorial_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:mocktail/mocktail.dart';

class _CompleteTutorial extends Mock implements CompleteTutorialUseCase {}

class _SaveProfile extends Mock implements SaveProfileUseCase {}

class _FetchEntitlement extends Mock implements FetchEntitlementUseCase {}

class _LoadDocuments extends Mock implements LoadLegalDocumentsUseCase {}

class _AcceptTerms extends Mock implements AcceptTermsUseCase {}

Future<GlobalKey> _show(WidgetTester tester, Widget screen) async {
  final boundaryKey = GlobalKey();
  await tester.pumpWidget(
    MaterialApp(
      key: UniqueKey(),
      theme: AppTheme.light,
      locale: const Locale('ja'),
      localizationsDelegates: AppLocalizations.localizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: RepaintBoundary(key: boundaryKey, child: screen),
    ),
  );
  await tester.pumpAndSettle();
  return boundaryKey;
}

Future<Uint8List> _capture(
  WidgetTester tester,
  Widget screen, {
  int tutorialPage = 0,
}) async {
  final key = await _show(tester, screen);
  for (var page = 0; page < tutorialPage; page++) {
    await tester.drag(find.byType(PageView), const Offset(-350, 0));
    await tester.pumpAndSettle();
  }
  await tester.runAsync(() async {
    for (final element in find.byType(Image).evaluate()) {
      await precacheImage((element.widget as Image).image, element);
    }
  });
  await tester.pumpAndSettle();
  final pixels = await tester.runAsync(() async {
    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(key),
    );
    final image = await boundary.toImage(pixelRatio: 1);
    try {
      final data = await image.toByteData(format: ui.ImageByteFormat.rawRgba);
      return data?.buffer.asUint8List();
    } finally {
      image.dispose();
    }
  });
  if (pixels == null) throw StateError('画面のピクセルを取得できませんでした');
  return pixels;
}

void main() {
  setUp(() {
    final view = TestWidgetsFlutterBinding.ensureInitialized()
        .platformDispatcher
        .views
        .first;
    view.physicalSize = const Size(390, 844);
    view.devicePixelRatio = 1;
  });
  tearDown(() {
    final view =
        TestWidgetsFlutterBinding.instance.platformDispatcher.views.first;
    view.resetPhysicalSize();
    view.resetDevicePixelRatio();
  });

  testWidgets('スプラッシュのとき、モックと通常版の描画が一致する', (tester) async {
    final expected = await _capture(tester, const MockSplashScreen());
    final rendered = await _capture(tester, const SplashScreen());
    expect(listEquals(rendered, expected), isTrue);
  });

  testWidgets('ホームのとき、本文とナビゲーションの配置がモックと一致する', (tester) async {
    await _show(tester, const MockHomeScreen());
    expect(find.byType(MockNavigation), findsOneWidget);
    final cards = find.byType(AppCard);
    final positions = [
      for (var index = 0; index < cards.evaluate().length; index++)
        tester.getRect(cards.at(index)),
    ];
    await _show(tester, const HomeScreen(showCalls: true));
    expect(find.byType(MockNavigation), findsNothing);
    expect(find.byType(AppNavigation), findsOneWidget);
    expect([
      for (var index = 0; index < cards.evaluate().length; index++)
        tester.getRect(cards.at(index)),
    ], positions);
    expect(tester.widget<Scaffold>(find.byType(Scaffold)).extendBody, isTrue);
  });

  testWidgets('チュートリアルの全4ページのとき、モックと通常版の描画が一致する', (tester) async {
    for (var page = 0; page < 4; page++) {
      final expected = await _capture(
        tester,
        const MockTutorialScreen(),
        tutorialPage: page,
      );
      final rendered = await _capture(
        tester,
        BlocProvider(
          create: (_) => TutorialCubit(_CompleteTutorial()),
          child: const TutorialScreen(),
        ),
        tutorialPage: page,
      );
      expect(
        listEquals(rendered, expected),
        isTrue,
        reason: '${page + 1}ページ目の描画差分',
      );
    }
  });

  testWidgets('初期設定の利用可能な選択肢を表示するとき、モックとフォームの描画が一致する', (tester) async {
    tester.view.physicalSize = const Size(390, 640);
    final fetch = _FetchEntitlement();
    when(fetch.call).thenAnswer((_) async => const Success(Plan.premium));
    final expected = await _capture(tester, const MockInitialSettingsScreen());
    final rendered = await _capture(
      tester,
      MultiBlocProvider(
        providers: [
          BlocProvider(create: (_) => InitialSettingsCubit(_SaveProfile())),
          BlocProvider(create: (_) => EntitlementCubit(fetch)..refresh()),
        ],
        child: const InitialSettingsScreen(),
      ),
    );
    expect(listEquals(rendered, expected), isTrue);
  });

  testWidgets('規約のとき、ブランド・本文パネル・同意ボタンの配置がモックと一致する', (tester) async {
    final load = _LoadDocuments();
    when(() => load('ja')).thenAnswer(
      (_) async => const Success(
        LegalDocuments(
          terms: '開発用規約',
          privacy: '開発用プライバシー説明',
          version: currentLegalVersion,
        ),
      ),
    );
    await _show(tester, const MockTermsScreen());
    final brand = tester.getRect(find.byType(AppBrand));
    final card = tester.getRect(find.byType(AppCard));
    final agree = tester.getRect(find.widgetWithText(FilledButton, '同意して続ける'));
    await _show(
      tester,
      BlocProvider(
        create: (_) => TermsCubit(load, _AcceptTerms()),
        child: const TermsScreen(),
      ),
    );
    expect(tester.getRect(find.byType(AppBrand)), brand);
    expect(tester.getRect(find.byType(AppCard)), card);
    expect(tester.getRect(find.widgetWithText(FilledButton, '同意して続ける')), agree);
  });
}
