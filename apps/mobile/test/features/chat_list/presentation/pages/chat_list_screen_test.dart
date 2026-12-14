import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/chat/data/in_memory_chat_session_repository.dart';
import 'package:halolang/features/chat_list/application/chat_list_cubit.dart';
import 'package:halolang/features/chat_list/presentation/pages/chat_list_screen.dart';
import 'package:halolang/l10n/app_localizations.dart';

import '../../../../support/entitlement_test_support.dart';

void main() {
  for (final (plan, showsFilters) in [
    (null, false),
    (Plan.free, false),
    (Plan.standard, true),
    (Plan.premium, true),
  ]) {
    testWidgets('$plan のチャット一覧に利用権に応じたフィルターを表示する', (tester) async {
      final sessions = InMemoryChatSessionRepository();
      final cubit = ChatListCubit(sessions, testFetchEntitlement(plan))..load();
      addTearDown(cubit.close);
      addTearDown(sessions.close);

      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: BlocProvider.value(value: cubit, child: const ChatListScreen()),
        ),
      );
      await tester.pumpAndSettle();

      expect(
        find.text('No conversations yet. Start a new chat.'),
        findsOneWidget,
      );
      expect(
        find.byType(ChoiceChip),
        showsFilters ? findsNWidgets(3) : findsNothing,
      );
      expect(find.byTooltip('New chat'), findsOneWidget);
    });
  }
}
