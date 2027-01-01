import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/mock/mock_app.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_navigation.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';
import 'package:halolang/features/calendar/presentation/pages/mock_calendar_screen.dart';
import 'package:halolang/features/calling/presentation/pages/mock_calling_screen.dart';
import 'package:halolang/features/call_list/presentation/pages/mock_call_list_screen.dart';
import 'package:halolang/features/chat_list/presentation/pages/mock_chat_list_screen.dart';
import 'package:halolang/features/chat/presentation/pages/mock_chat_screen.dart';
import 'package:halolang/features/feedback/presentation/pages/mock_feedback_screen.dart';
import 'package:halolang/features/home/presentation/pages/mock_home_screen.dart';
import 'package:halolang/features/initial_settings/presentation/pages/mock_initial_settings_screen.dart';
import 'package:halolang/features/setting/presentation/pages/mock_setting_screen.dart';
import 'package:halolang/features/terms/presentation/pages/mock_terms_screen.dart';

const _routes = [
  '/splash',
  '/tutorial',
  '/terms',
  '/initial-settings',
  '/home',
  '/chats',
  '/calendar',
  '/chat',
  '/calls',
  '/calling',
  '/settings',
  '/profile',
  '/plans',
  '/plans/free',
  '/plans/standard',
  '/plans/premium',
  '/legal',
  '/contact',
  '/account-deletion',
  '/feedback',
  '/error',
];

Future<void> _open(
  WidgetTester tester,
  String route, {
  Locale locale = const Locale('ja'),
  Size size = const Size(390, 844),
  double textScale = 1,
}) async {
  tester.view.physicalSize = size;
  tester.view.devicePixelRatio = 1;
  tester.platformDispatcher.textScaleFactorTestValue = textScale;
  await tester.pumpWidget(
    MockApp(key: UniqueKey(), initialLocation: route, locale: locale),
  );
  await tester.pumpAndSettle();
}

void _usePhoneInsets(WidgetTester tester) {
  tester.view.padding = const FakeViewPadding();
  tester.view.viewPadding = const FakeViewPadding();
  addTearDown(tester.view.resetPadding);
  addTearDown(tester.view.resetViewPadding);
}

Future<void> _scrollUntilVisible(
  WidgetTester tester,
  Finder target,
  Finder scrollable,
) async {
  for (var i = 0; i < 50 && target.evaluate().isEmpty; i++) {
    await tester.timedDrag(
      scrollable,
      const Offset(0, -160),
      const Duration(milliseconds: 350),
    );
    await tester.pumpAndSettle();
  }
  expect(target, findsOneWidget);
  await tester.ensureVisible(target);
  await tester.pumpAndSettle();
}

void main() {
  tearDown(() {
    final binding = TestWidgetsFlutterBinding.instance;
    binding.platformDispatcher.clearTextScaleFactorTestValue();
    binding.platformDispatcher.views.first.resetPhysicalSize();
    binding.platformDispatcher.views.first.resetDevicePixelRatio();
  });

  testWidgets('モック設定では設定値を押しても遷移せずプロフィールカードで開く', (tester) async {
    await _open(tester, '/settings');
    final name = find.text('Emma');
    expect(name, findsNWidgets(2));
    await tester.tap(name.last);
    await tester.pumpAndSettle();
    expect(find.byType(MockSettingScreen), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    expect(find.byType(MockSettingScreen), findsNothing);
  });

  for (final locale in [
    const Locale('ja'),
    const Locale('en'),
    const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'),
    const Locale('ko'),
  ]) {
    testWidgets('${locale.toLanguageTag()}で全画面を開いたとき、表示エラーがない', (tester) async {
      for (final route in _routes) {
        await _open(tester, route, locale: locale);
        expect(find.byType(Scaffold), findsWidgets, reason: route);
        expect(tester.takeException(), isNull, reason: route);
        if (route == '/tutorial') {
          for (var page = 1; page < 4; page++) {
            await tester.drag(find.byType(PageView), const Offset(-350, 0));
            await tester.pumpAndSettle();
            expect(tester.takeException(), isNull, reason: 'tutorial $page');
          }
        }
      }
    });
  }

  testWidgets('小画面・文字拡大でも全画面をスクロールして確認できる', (tester) async {
    final errors = <String>[];
    for (final locale in [
      const Locale('ja'),
      const Locale('en'),
      const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'),
      const Locale('ko'),
    ]) {
      for (final route in _routes) {
        await _open(
          tester,
          route,
          locale: locale,
          size: const Size(320, 640),
          textScale: 1.5,
        );
        final error = tester.takeException();
        if (error != null) errors.add('$locale $route: $error');
        final lists = find.byType(ListView);
        if (lists.evaluate().isNotEmpty) {
          await tester.drag(lists.first, const Offset(0, -1800));
          await tester.pumpAndSettle();
          final error = tester.takeException();
          if (error != null) errors.add('$locale $route 下部: $error');
        }
      }
    }
    expect(errors, isEmpty);
  });

  testWidgets('スマホの標準文字サイズのとき、主要画面が縦スクロールなしで収まる', (tester) async {
    final overflow = <String>[];
    tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
    tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 24);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    for (final route in [
      '/home',
      '/tutorial',
      '/initial-settings',
      '/calls',
      '/calling',
      '/contact',
      '/error',
    ]) {
      await _open(tester, route);
      final pages = route == '/tutorial' ? 4 : 1;
      for (var page = 0; page < pages; page++) {
        for (final scrollable in tester.stateList<ScrollableState>(
          find.byType(Scrollable),
        )) {
          if (axisDirectionToAxis(scrollable.axisDirection) == Axis.vertical &&
              scrollable.position.maxScrollExtent > 0) {
            overflow.add(
              '$route ($page): ${scrollable.position.maxScrollExtent}',
            );
          }
        }
        expect(tester.takeException(), isNull, reason: '$route ($page)');
        if (page < pages - 1) {
          await tester.drag(find.byType(PageView), const Offset(-350, 0));
          await tester.pumpAndSettle();
        }
      }
    }
    expect(overflow, isEmpty);
  });

  testWidgets('日本語で小さめのスマホのとき、ホーム・通話・案内画面が収まる', (tester) async {
    _usePhoneInsets(tester);
    final overflow = <String>[];
    for (final route in [
      '/home',
      '/calls',
      '/calling',
      '/tutorial',
      '/error',
    ]) {
      await _open(tester, route, size: const Size(360, 800));
      final pages = route == '/tutorial' ? 4 : 1;
      for (var page = 0; page < pages; page++) {
        for (final scrollable in tester.stateList<ScrollableState>(
          find.byType(Scrollable),
        )) {
          if (axisDirectionToAxis(scrollable.axisDirection) == Axis.vertical &&
              scrollable.position.maxScrollExtent > 0) {
            overflow.add(
              '$route ($page): ${scrollable.position.maxScrollExtent}',
            );
          }
        }
        expect(tester.takeException(), isNull, reason: '$route ($page)');
        if (page < pages - 1) {
          await tester.drag(find.byType(PageView), const Offset(-320, 0));
          await tester.pumpAndSettle();
        }
      }
    }
    expect(overflow, isEmpty);
  });

  testWidgets('小画面と安全領域で通話プレビューの操作に到達できる', (tester) async {
    _usePhoneInsets(tester);
    tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
    tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 24);
    await _open(tester, '/calling', size: const Size(360, 800));
    final feedback = find.widgetWithText(FilterChip, '会話の振り返り');
    await _scrollUntilVisible(
      tester,
      feedback,
      find.descendant(
        of: find.byType(MockCallingScreen),
        matching: find.byType(Scrollable),
      ),
    );
    expect(feedback.hitTestable(), findsOneWidget);
    expect(find.byTooltip('終了する').hitTestable(), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('文字を拡大してキーボードを開いたとき、フォーム末尾までスクロールできる', (tester) async {
    _usePhoneInsets(tester);
    addTearDown(tester.view.resetViewInsets);
    for (final route in ['/initial-settings', '/profile', '/contact']) {
      await _open(tester, route, size: const Size(320, 640), textScale: 1.5);
      await tester.tap(find.byType(TextField).first);
      tester.view.viewInsets = const FakeViewPadding(bottom: 260);
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull, reason: route);
      final button = find.descendant(
        of: find.byType(MockPrimaryButton),
        matching: find.byType(FilledButton),
      );
      await _scrollUntilVisible(
        tester,
        button,
        find
            .descendant(
              of: find.byType(ListView),
              matching: find.byType(Scrollable),
            )
            .first,
      );
      expect(button.hitTestable(), findsOneWidget, reason: route);
      expect(MediaQuery.textScalerOf(tester.element(button)).scale(16), 24);
      expect(tester.takeException(), isNull, reason: route);
      tester.view.resetViewInsets();
    }
  });

  testWidgets('グラスナビをタップしたとき、画面と選択表示が切り替わる', (tester) async {
    await _open(tester, '/home');
    for (final (label, screen, index) in [
      ('チャット', MockChatListScreen, 0),
      ('通話', MockCallListScreen, 1),
      ('カレンダー', MockCalendarScreen, 2),
      ('設定', MockSettingScreen, 3),
    ]) {
      final navigation = find.byType(AppNavigation);
      await tester.tap(
        find.descendant(of: navigation, matching: find.text(label)),
      );
      await tester.pumpAndSettle();
      expect(find.byType(screen), findsOneWidget);
      expect(tester.widget<AppNavigation>(navigation).selectedIndex, index);
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets('プロフィールカードから詳細を開き職業を選べる', (tester) async {
    await _open(tester, '/settings');
    expect(find.text('名前'), findsOneWidget);
    expect(find.text('言語'), findsOneWidget);
    expect(find.text('職業'), findsOneWidget);
    expect(find.text('生年月日'), findsNothing);

    await tester.tap(find.byKey(const ValueKey('setting-profile-card')));
    await tester.pumpAndSettle();
    expect(find.text('プロフィール設定'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('profile-occupation')));
    await tester.pumpAndSettle();
    await tester.tap(find.text('学生・就職活動').last);
    await tester.pumpAndSettle();
    expect(find.text('学生・就職活動'), findsOneWidget);

    expect(find.byKey(const ValueKey('profile-birth-date')), findsNothing);
  });

  testWidgets('ログインボタンはデータ管理の下にあり、ホームに設定注記を表示する', (tester) async {
    _usePhoneInsets(tester);
    await _open(tester, '/settings');
    await _scrollUntilVisible(
      tester,
      find.text('ログイン'),
      find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    expect(find.text('ログイン'), findsOneWidget);

    await _open(tester, '/home');
    expect(find.text('設定されている言語、会話モードで開始されます'), findsOneWidget);
  });

  testWidgets('グラスナビを表示したとき、背景は透ける位置まで広がり本文と操作領域は隠れない', (tester) async {
    tester.view.padding = const FakeViewPadding(bottom: 34);
    tester.view.viewPadding = const FakeViewPadding(bottom: 34);
    addTearDown(tester.view.resetPadding);
    addTearDown(tester.view.resetViewPadding);
    await _open(tester, '/home');
    final navigation = find.byType(MockNavigation);
    final glass = tester.getRect(
      find.descendant(of: navigation, matching: find.byType(BackdropFilter)),
    );
    expect(glass.left, greaterThan(0));
    expect(glass.right, lessThan(390));
    expect(glass.bottom, lessThanOrEqualTo(844 - 34));
    expect(
      tester.getRect(find.byType(MockBackground)).bottom,
      greaterThanOrEqualTo(glass.bottom),
    );
    expect(tester.getRect(find.byType(ListView)).bottom, lessThan(glass.top));
    final targets = find.descendant(
      of: navigation,
      matching: find.byType(InkWell),
    );
    expect(targets, findsNWidgets(4));
    for (var index = 0; index < 4; index++) {
      final size = tester.getSize(targets.at(index));
      expect(size.width, greaterThanOrEqualTo(48));
      expect(size.height, greaterThanOrEqualTo(48));
      expect(targets.at(index).hitTestable(), findsOneWidget);
    }
  });

  testWidgets('各言語・声のチャットを開いたとき、ヘッダーと発言のアバターが一致する', (tester) async {
    for (final language in LearningLanguage.values) {
      for (final female in [false, true]) {
        await _open(tester, '/chat?language=${language.name}&female=$female');
        for (final avatar in tester.widgetList<MockAvatar>(
          find.byType(MockAvatar),
        )) {
          expect(avatar.language, language);
          expect(avatar.female, female);
        }
        await tester.runAsync(() async {
          final context = tester.element(find.byType(MockChatScreen));
          await precacheImage(
            AssetImage(language.avatarAsset(female: female)),
            context,
          );
        });
        await tester.pumpAndSettle();
        for (final image in tester.renderObjectList<RenderImage>(
          find.byType(RawImage),
        )) {
          expect(image.image, isNotNull);
        }
        expect(tester.takeException(), isNull);
      }
    }
  });

  testWidgets('通話一覧でモードを切り替えたとき、相手の画像は変わらない', (tester) async {
    await _open(tester, '/calls');
    final before = tester
        .widgetList<Image>(find.byType(Image))
        .map((image) => image.image)
        .toList();
    await tester.tap(find.widgetWithText(ChoiceChip, 'ビジネス会話'));
    await tester.pumpAndSettle();
    final after = tester
        .widgetList<Image>(find.byType(Image))
        .map((image) => image.image)
        .toList();
    expect(after, before);
    await tester.tap(find.byTooltip('通話で話す').first);
    await tester.pumpAndSettle();
    expect(
      tester.widget<MockCallingScreen>(find.byType(MockCallingScreen)).mode,
      ConversationMode.business,
    );
  });

  testWidgets('小画面で文字を拡大してもチュートリアルの全ページを表示できる', (tester) async {
    _usePhoneInsets(tester);
    await _open(
      tester,
      '/tutorial',
      size: const Size(320, 640),
      textScale: 1.5,
    );
    for (var page = 0; page < 4; page++) {
      for (var drag = 0; drag < 3; drag++) {
        await tester.timedDrag(
          find.byType(PageView),
          const Offset(0, -200),
          const Duration(milliseconds: 350),
        );
        await tester.pumpAndSettle();
      }
      expect(tester.takeException(), isNull, reason: 'tutorial $page');
      if (page < 3) {
        await tester.fling(find.byType(PageView), const Offset(-120, 0), 1000);
        await tester.pumpAndSettle();
      }
    }
    expect(find.text('さっそく始める'), findsOneWidget);
  });

  testWidgets('チュートリアル完了から初期設定とホームへ移動できる', (tester) async {
    _usePhoneInsets(tester);
    await _open(tester, '/tutorial');
    expect(find.text('さっそく始める'), findsNothing);
    for (var i = 0; i < 3; i++) {
      await tester.drag(find.byType(PageView), const Offset(-350, 0));
      await tester.pumpAndSettle();
    }
    await tester.tap(find.text('さっそく始める'));
    await tester.pumpAndSettle();
    expect(find.byType(MockTermsScreen), findsOneWidget);
    await tester.tap(find.text('同意して続ける'));
    await tester.pumpAndSettle();
    expect(find.byType(MockInitialSettingsScreen), findsOneWidget);
    await tester.scrollUntilVisible(
      find.text('設定を完了してはじめる'),
      200,
      scrollable: find
          .descendant(
            of: find.byType(ListView),
            matching: find.byType(Scrollable),
          )
          .first,
    );
    await tester.tap(find.text('設定を完了してはじめる'));
    await tester.pumpAndSettle();
    expect(find.byType(MockHomeScreen), findsOneWidget);
  });

  testWidgets('設定から開いたチュートリアルと規約には初回用ボタンがない', (tester) async {
    await _open(tester, '/tutorial?read-only=true');
    for (var i = 0; i < 3; i++) {
      await tester.drag(find.byType(PageView), const Offset(-350, 0));
      await tester.pumpAndSettle();
    }
    expect(find.text('さっそく始める'), findsNothing);
    await _open(tester, '/terms?read-only=true');
    expect(find.text('同意して続ける'), findsNothing);
    expect(find.text('同意しない'), findsNothing);
  });

  testWidgets('画面一覧から選択でき、UI言語を変えても会話言語は変わらない', (tester) async {
    await _open(tester, '/home');
    await tester.tap(find.byTooltip('画面一覧'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('060  チャットで話す'));
    await tester.pumpAndSettle();
    expect(find.byType(MockChatScreen), findsOneWidget);
    expect(find.text('Hello! How was your day?'), findsOneWidget);
    expect(find.text('メッセージを入力...'), findsOneWidget);
    await tester.tap(find.byTooltip('プレビューの表示言語'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('한국어'));
    await tester.pumpAndSettle();
    expect(find.text('Hello! How was your day?'), findsOneWidget);
    expect(find.text('메시지 입력...'), findsOneWidget);
  });

  testWidgets('モードフィルターは振り返りを除外し、送信操作はサンプルを増やさない', (tester) async {
    _usePhoneInsets(tester);
    tester.view.padding = const FakeViewPadding(top: 24, bottom: 24);
    tester.view.viewPadding = const FakeViewPadding(top: 24, bottom: 24);
    await _open(tester, '/chats');
    await _scrollUntilVisible(
      tester,
      find.text('会話の振り返り'),
      find.descendant(
        of: find.byType(MockChatListScreen),
        matching: find.byType(Scrollable),
      ),
    );
    expect(find.text('会話の振り返り'), findsOneWidget);
    await tester.tap(find.widgetWithText(ChoiceChip, 'ビジネス会話'));
    await tester.pumpAndSettle();
    expect(find.text('会話の振り返り'), findsNothing);
    await _open(tester, '/chat');
    await tester.enterText(find.byType(TextField), 'Hello preview');
    await tester.pump();
    await tester.tap(find.byTooltip('送信する'));
    await tester.pumpAndSettle();
    expect(find.byType(SnackBar), findsOneWidget);
    expect(find.text('Hello preview'), findsOneWidget);
  });

  testWidgets('通話の戻る確認を取り消せて、振り返り後は通話元へ戻る', (tester) async {
    _usePhoneInsets(tester);
    await _open(tester, '/home');
    await tester.tap(find.text('通話で話す'));
    await tester.pumpAndSettle();
    expect(find.byType(MockCallingScreen), findsOneWidget);
    expect(find.byIcon(Icons.videocam_off_outlined), findsNothing);
    await tester.tap(find.byTooltip('戻る'));
    await tester.pumpAndSettle();
    expect(find.text('通話を終了しますか？'), findsOneWidget);
    await tester.tap(find.text('続ける'));
    await tester.pumpAndSettle();
    await tester.scrollUntilVisible(
      find.widgetWithText(FilterChip, '会話の振り返り'),
      150,
    );
    await tester.tap(find.widgetWithText(FilterChip, '会話の振り返り'));
    await tester.tap(find.byTooltip('終了する'));
    await tester.pumpAndSettle();
    expect(find.byType(MockFeedbackScreen), findsOneWidget);
    await tester.tap(find.byTooltip('戻る'));
    await tester.pumpAndSettle();
    expect(find.byType(MockHomeScreen), findsOneWidget);
    expect(find.byType(MockCallingScreen), findsNothing);
  });

  testWidgets('繁体字の端末ロケールは簡体字と扱わず英語で表示する', (tester) async {
    await _open(
      tester,
      '/home',
      locale: const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant'),
    );
    expect(find.text('Welcome!'), findsOneWidget);
  });
}
