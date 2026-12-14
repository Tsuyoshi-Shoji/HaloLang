import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/call_list/application/call_list_cubit.dart';
import 'package:halolang/features/call_list/presentation/pages/call_list_screen.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';
import 'package:halolang/features/setting/domain/profile_repository.dart';
import 'package:halolang/l10n/app_localizations.dart';

void main() {
  const profile = (
    displayName: 'Alex',
    learningLanguage: LearningLanguage.ko,
    conversationMode: ConversationMode.business,
    occupation: null,
    birthDate: null,
  );

  test('利用権が不明なとき、保存済みの言語とモードを保持する', () async {
    final cubit = CallListCubit(
      LoadProfileUseCase(_ProfileRepository(const Success(profile))),
      FetchEntitlementUseCase(
        _EntitlementRepository(const Failure(FailureKind.unavailable)),
      ),
    );
    addTearDown(cubit.close);
    await cubit.load();
    expect(cubit.state.status, CallListStatus.ready);
    expect(cubit.state.profile?.learningLanguage, LearningLanguage.ko);
    expect(cubit.state.profile?.conversationMode, ConversationMode.business);
    expect(cubit.state.mode, ConversationMode.daily);
    expect(cubit.state.plan, isNull);
    cubit.selectMode(ConversationMode.daily);
    cubit.selectMode(ConversationMode.business);
    expect(cubit.state.mode, ConversationMode.daily);
  });

  test('スタンダードは通話できず、通話モード変更もできない', () async {
    final cubit = CallListCubit(
      LoadProfileUseCase(_ProfileRepository(const Success(profile))),
      FetchEntitlementUseCase(
        _EntitlementRepository(const Success(Plan.standard)),
      ),
    );
    addTearDown(cubit.close);
    await cubit.load();
    expect(cubit.state.canStartCall, isFalse);
    cubit.selectMode(ConversationMode.daily);
    cubit.selectMode(ConversationMode.business);
    expect(cubit.state.mode, ConversationMode.daily);
  });

  test('プレミアムでは通話を開始できる', () async {
    final cubit = CallListCubit(
      LoadProfileUseCase(_ProfileRepository(const Success(profile))),
      FetchEntitlementUseCase(
        _EntitlementRepository(const Success(Plan.premium)),
      ),
    );
    addTearDown(cubit.close);
    await cubit.load();
    expect(cubit.state.canStartCall, isTrue);
  });

  test('プロフィールの読み込み失敗は空の一覧として扱わない', () async {
    final cubit = CallListCubit(
      LoadProfileUseCase(
        _ProfileRepository(const Failure(FailureKind.storage)),
      ),
      FetchEntitlementUseCase(_EntitlementRepository(const Success(Plan.free))),
    );
    addTearDown(cubit.close);
    await cubit.load();
    expect(cubit.state.status, CallListStatus.profileFailure);
  });

  testWidgets('利用権が不明なとき、通話を無効にして理由を表示する', (tester) async {
    final cubit = CallListCubit(
      LoadProfileUseCase(_ProfileRepository(const Success(profile))),
      FetchEntitlementUseCase(
        _EntitlementRepository(const Failure(FailureKind.unavailable)),
      ),
    );
    addTearDown(cubit.close);
    await cubit.load();
    await tester.pumpWidget(
      BlocProvider.value(
        value: cubit,
        child: const MaterialApp(
          locale: Locale('ja'),
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: CallListScreen(),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('한국어 · AI'), findsOneWidget);
    expect(find.text('利用権を確認できません。通話は開始できません。再試行してください。'), findsOneWidget);
    final buttons = tester.widgetList<IconButton>(
      find.byWidgetPredicate(
        (widget) => widget is IconButton && widget.tooltip == '通話で話す',
      ),
    );
    expect(buttons, isEmpty);
  });
}

class _ProfileRepository implements ProfileRepository {
  _ProfileRepository(this.result);
  final Result<Profile?> result;

  @override
  Future<Result<Profile?>> load() async => result;

  @override
  Future<Result<String?>> loadPhoto() async => const Success(null);

  @override
  Future<Result<void>> save(Profile profile) async => const Success(null);

  @override
  Future<Result<void>> saveWithPhoto(Profile profile, String? photo) async =>
      const Success(null);
}

class _EntitlementRepository implements EntitlementRepository {
  _EntitlementRepository(this.result);
  final Result<Plan> result;

  @override
  Future<Result<Plan>> fetchPlan() async => result;
}
