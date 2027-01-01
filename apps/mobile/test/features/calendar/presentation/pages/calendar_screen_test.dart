import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calendar/presentation/pages/calendar_screen.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/l10n/app_localizations.dart';

import '../../../../support/entitlement_test_support.dart';

void main() {
  testWidgets('日付を選ぶとその日のチャット・通話フィードバックを表示する', (tester) async {
    _useTallViewport(tester);
    final today = DateUtils.dateOnly(DateTime.now());
    final repository = _FeedbackRepository({
      today: DailyFeedback(
        date: today,
        chat: _feedback(3),
        call: _feedback(4, sessionIndex: 1),
      ),
    });
    await tester.pumpWidget(_app(repository));
    await tester.pumpAndSettle();

    expect(find.text('学習カレンダー').first, findsOneWidget);
    expect(find.text('チャット'), findsNWidgets(2));
    expect(find.text('通話'), findsOneWidget);
    expect(find.text('3 / 5'), findsNWidgets(5));
    expect(find.text('4 / 5'), findsNWidgets(5));
    expect(find.text('Uses clear details.'), findsNWidgets(10));
    expect(find.text('You organize your ideas clearly.'), findsNWidgets(2));
    expect(find.text('Try adding a reason.'), findsNWidgets(2));
    expect(find.text('通話 1 の発言 1'), findsNWidgets(2));
    expect(repository.loadedMonth, DateTime(today.year, today.month));
  });

  testWidgets('明示確認後に選択日のチャットを日別フィードバックとして更新する', (tester) async {
    _useTallViewport(tester);
    final repository = _FeedbackRepository(const {});
    await tester.pumpWidget(_app(repository));
    await tester.pumpAndSettle();

    final updateButton = find.text('チャットの振り返りを更新').first;
    await tester.tap(updateButton);
    await tester.pumpAndSettle();
    expect(find.textContaining('この日のチャットで送信した'), findsOneWidget);
    await tester.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.widgetWithText(FilledButton, 'チャットの振り返りを更新'),
      ),
    );
    await tester.pumpAndSettle();

    expect(repository.generatedDate, DateUtils.dateOnly(DateTime.now()));
    expect(find.text('3 / 5'), findsNWidgets(5));
  });

  testWidgets('履歴削除時に表示済みの日次結果と遅延生成結果を表示しない', (tester) async {
    _useTallViewport(tester);
    final today = DateUtils.dateOnly(DateTime.now());
    final repository = _InvalidatingFeedbackRepository({
      today: DailyFeedback(date: today, chat: _feedback(3)),
    });
    addTearDown(repository.invalidations.close);
    await tester.pumpWidget(_app(repository));
    await tester.pumpAndSettle();
    expect(find.text('3 / 5'), findsNWidgets(5));

    await tester.tap(find.text('チャットの振り返りを更新').first);
    await tester.pumpAndSettle();
    await tester.tap(
      find.descendant(
        of: find.byType(AlertDialog),
        matching: find.widgetWithText(FilledButton, 'チャットの振り返りを更新'),
      ),
    );
    await tester.pump();
    repository.entries.clear();
    repository.invalidations.add(null);
    await tester.pump();
    await tester.pump();
    expect(find.text('3 / 5'), findsNothing);

    repository.generated.complete(_feedback(4));
    await tester.pumpAndSettle();
    expect(find.text('4 / 5'), findsNothing);
  });
}

void _useTallViewport(WidgetTester tester) {
  tester.view.physicalSize = const Size(390, 1600);
  tester.view.devicePixelRatio = 1;
  tester.view.padding = const FakeViewPadding();
  tester.view.viewPadding = const FakeViewPadding();
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPadding);
  addTearDown(tester.view.resetViewPadding);
}

Widget _app(FeedbackRepository repository) => MaterialApp(
  locale: const Locale('ja'),
  localizationsDelegates: AppLocalizations.localizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: CalendarScreen(
    repository: repository,
    fetchEntitlement: testFetchEntitlement(Plan.standard),
  ),
);

ConversationFeedback _feedback(int score, {int? sessionIndex}) =>
    ConversationFeedback(
      scores: {for (final axis in FeedbackAxis.values) axis: score},
      hints: const [FeedbackHint.addReason],
      reasons: {
        for (final axis in FeedbackAxis.values) axis: 'Uses clear details.',
      },
      evidenceMessageIndices: {
        for (final axis in FeedbackAxis.values)
          axis: [
            FeedbackEvidence(messageIndex: 0, sessionIndex: sessionIndex),
            if (score >= 4)
              FeedbackEvidence(messageIndex: 1, sessionIndex: sessionIndex),
          ],
      },
      strength: 'You organize your ideas clearly.',
      strengthEvidenceMessageIndices: [
        FeedbackEvidence(messageIndex: 0, sessionIndex: sessionIndex),
      ],
      nextStep: 'Try adding a reason.',
      nextStepEvidenceMessageIndices: [
        FeedbackEvidence(messageIndex: 0, sessionIndex: sessionIndex),
      ],
      createdAt: DateTime.now(),
    );

class _FeedbackRepository implements FeedbackRepository {
  _FeedbackRepository(this.entries);

  final Map<DateTime, DailyFeedback> entries;
  DateTime? loadedMonth;
  DateTime? generatedDate;

  @override
  Future<Map<DateTime, DailyFeedback>> loadMonth(DateTime month) async {
    loadedMonth = month;
    return entries;
  }

  @override
  Future<ConversationFeedback> generateChatForDay({
    required DateTime date,
    required DateTime startAt,
    required DateTime endAt,
  }) async {
    generatedDate = date;
    return _feedback(3);
  }

  @override
  Future<ConversationFeedback?> load(String conversationId) async => null;

  @override
  Future<ConversationFeedback> generate(String conversationId) async =>
      _feedback(3);

  @override
  Future<void> delete(String conversationId) async {}

  @override
  Future<void> deleteDaily(DateTime date, DailyFeedbackKind kind) async {}

  @override
  Future<ConversationFeedback> submitCallForDay({
    required DateTime date,
    required String sessionId,
    required LearningLanguage learningLanguage,
    required ConversationMode conversationMode,
    required List<String> messages,
  }) async => _feedback(3);
}

class _InvalidatingFeedbackRepository extends _FeedbackRepository
    implements DailyFeedbackInvalidation {
  _InvalidatingFeedbackRepository(super.entries);

  final invalidations = StreamController<void>.broadcast(sync: true);
  final generated = Completer<ConversationFeedback>();

  @override
  Stream<void> get dailyFeedbackInvalidations => invalidations.stream;

  @override
  Future<ConversationFeedback> generateChatForDay({
    required DateTime date,
    required DateTime startAt,
    required DateTime endAt,
  }) => generated.future;
}
