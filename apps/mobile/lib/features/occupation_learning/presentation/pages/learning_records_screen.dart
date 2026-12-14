import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/occupation_presentation.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';
import 'package:halolang/features/occupation_learning/presentation/bloc/learning_records_cubit.dart';
import 'package:halolang/features/occupation_learning/presentation/scene_display_language.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:intl/intl.dart' as intl;

/// SCR-110 学習記録画面。
class LearningRecordsScreen extends StatelessWidget {
  const LearningRecordsScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return BlocBuilder<LearningRecordsCubit, LearningRecordsState>(
      builder: (context, state) {
        final canDeleteAll =
            state.status == OperationStatus.success &&
            state.records.isNotEmpty &&
            !state.isDeleting;
        return AppScaffold(
          title: l10n.learningRecordsTitle,
          backButton: true,
          trailing: IconButton(
            tooltip: l10n.learningRecordsDeleteAll,
            onPressed: canDeleteAll ? () => _confirmDeleteAll(context) : null,
            icon: const Icon(Icons.delete_sweep_outlined),
          ),
          child: switch (state.status) {
            OperationStatus.initial || OperationStatus.loading => const Center(
              child: CircularProgressIndicator(),
            ),
            OperationStatus.failure => _LoadFailure(
              onRetry: () =>
                  unawaited(context.read<LearningRecordsCubit>().load()),
            ),
            OperationStatus.success => _RecordList(state: state),
          },
        );
      },
    );
  }

  Future<void> _confirmDeleteAll(BuildContext context) async {
    final l10n = AppLocalizations.of(context);
    final cubit = context.read<LearningRecordsCubit>();
    final confirmed = await _confirm(
      context,
      title: l10n.learningRecordsDeleteAllTitle,
      detail: l10n.learningRecordsDeleteAllDetail,
    );
    if (!confirmed || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    _notifyDeleteResult(messenger, l10n, await cubit.deleteAll());
  }
}

Future<bool> _confirm(
  BuildContext context, {
  required String title,
  required String detail,
}) async {
  final l10n = AppLocalizations.of(context);
  final result = await showDialog<bool>(
    context: context,
    builder: (context) => AlertDialog(
      title: Text(title),
      content: Text(detail),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context, false),
          child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, true),
          child: Text(l10n.learningRecordsDeleteConfirm),
        ),
      ],
    ),
  );
  return result == true;
}

void _notifyDeleteResult(
  ScaffoldMessengerState messenger,
  AppLocalizations l10n,
  LearningRecordsDeleteResult result,
) {
  if (!messenger.mounted) return;
  final message = switch (result) {
    LearningRecordsDeleteResult.deleted => l10n.learningRecordsDeleted,
    LearningRecordsDeleteResult.rateLimited => l10n.learningRecordsRateLimited,
    LearningRecordsDeleteResult.failed => l10n.learningRecordsDeleteFailed,
    LearningRecordsDeleteResult.ignored => null,
  };
  if (message == null) return;
  messenger.showSnackBar(SnackBar(content: Text(message)));
}

class _LoadFailure extends StatelessWidget {
  const _LoadFailure({required this.onRetry});

  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            InlineError(l10n.learningRecordsLoadFailed),
            OutlinedButton(
              onPressed: onRetry,
              child: Text(l10n.learningRecordsRetry),
            ),
          ],
        ),
      ),
    );
  }
}

class _RecordList extends StatelessWidget {
  const _RecordList({required this.state});

  final LearningRecordsState state;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 24),
      children: [
        Text(
          l10n.learningRecordsDescription,
          style: Theme.of(context).textTheme.bodySmall,
        ),
        const SizedBox(height: 16),
        if (state.records.isEmpty)
          Text(l10n.learningRecordsEmpty)
        else
          for (final record in state.records)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: _RecordCard(
                record: record,
                catalog: state.catalogs[record.occupation],
                catalogFailed: state.failedCatalogs.contains(record.occupation),
                isDeleting: identical(state.deletingRecord, record),
                canDelete: !state.isDeleting,
              ),
            ),
      ],
    );
  }
}

class _RecordCard extends StatelessWidget {
  const _RecordCard({
    required this.record,
    required this.catalog,
    required this.catalogFailed,
    required this.isDeleting,
    required this.canDelete,
  });

  final LearningRecord record;
  final OccupationSceneCatalog? catalog;
  final bool catalogFailed;
  final bool isDeleting;
  final bool canDelete;

  Future<void> _confirmDelete(BuildContext context, String target) async {
    final l10n = AppLocalizations.of(context);
    final cubit = context.read<LearningRecordsCubit>();
    final confirmed = await _confirm(
      context,
      title: l10n.learningRecordsDeleteTitle,
      detail: l10n.learningRecordsDeleteDetail(target),
    );
    if (!confirmed || !context.mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    _notifyDeleteResult(messenger, l10n, await cubit.deleteRecord(record));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final target = l10n.learningRecordsRecordTarget(
      record.occupation.label(l10n),
      record.learningLanguage.label(l10n),
    );
    final lastUsed = intl.DateFormat.yMMMd(
      Localizations.localeOf(context).toLanguageTag(),
    ).format(record.lastUsedAt);
    final hints = [
      for (final hint in FeedbackHint.values)
        if ((record.hintCounts[hint] ?? 0) > 0) hint,
    ];
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(target, style: theme.textTheme.titleMedium),
            const SizedBox(height: 4),
            Text(
              l10n.learningRecordsLastUsed(lastUsed),
              style: theme.textTheme.bodySmall,
            ),
            const SizedBox(height: 12),
            switch (catalog) {
              final catalog? => _CatalogDetails(
                record: record,
                catalog: catalog,
              ),
              null when catalogFailed => Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(l10n.learningRecordsCatalogUnavailable),
                  TextButton(
                    onPressed: () => unawaited(
                      context.read<LearningRecordsCubit>().retryCatalog(
                        record.occupation,
                      ),
                    ),
                    child: Text(l10n.learningRecordsRetry),
                  ),
                ],
              ),
              null => const LinearProgressIndicator(),
            },
            const SizedBox(height: 12),
            Text(l10n.learningRecordsHints, style: theme.textTheme.titleSmall),
            const SizedBox(height: 4),
            if (hints.isEmpty)
              Text(l10n.learningRecordsNone)
            else
              for (final hint in hints)
                Padding(
                  padding: const EdgeInsets.only(bottom: 4),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(
                        child: Text(l10n.feedbackPracticeHint(hint.name)),
                      ),
                      const SizedBox(width: 8),
                      Text(
                        l10n.learningRecordsHintCount(record.hintCounts[hint]!),
                      ),
                    ],
                  ),
                ),
            const SizedBox(height: 8),
            Align(
              alignment: AlignmentDirectional.centerEnd,
              child: isDeleting
                  ? const SizedBox.square(
                      dimension: 24,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : TextButton.icon(
                      onPressed: canDelete
                          ? () => _confirmDelete(context, target)
                          : null,
                      icon: const Icon(Icons.delete_outline_rounded),
                      label: Text(l10n.learningRecordsDelete),
                    ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CatalogDetails extends StatelessWidget {
  const _CatalogDetails({required this.record, required this.catalog});

  final LearningRecord record;
  final OccupationSceneCatalog catalog;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final displayLanguage = sceneDisplayLanguageOf(context);
    final uiLanguage = switch (displayLanguage) {
      SceneDisplayLanguage.ja => LearningLanguage.ja,
      SceneDisplayLanguage.en => LearningLanguage.en,
      SceneDisplayLanguage.zhHans => LearningLanguage.zh,
      SceneDisplayLanguage.ko => LearningLanguage.ko,
    };
    final practiced = [
      for (final scene in catalog.scenes)
        if (record.practicedSceneIds.contains(scene.sceneId)) scene,
    ];
    final vocabulary = [
      for (final scene in catalog.scenes)
        for (final item in scene.vocabulary)
          if (record.usedVocabularyIds.contains(item.id) ||
              record.presentedVocabularyIds.contains(item.id))
            item,
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          l10n.learningRecordsPracticedScenes(
            practiced.length,
            catalog.scenes.length,
          ),
          style: theme.textTheme.titleSmall,
        ),
        for (final scene in practiced)
          Text('・${scene.displayFor(displayLanguage).title}'),
        const SizedBox(height: 12),
        Text(l10n.learningRecordsVocabulary, style: theme.textTheme.titleSmall),
        const SizedBox(height: 4),
        if (vocabulary.isEmpty)
          Text(l10n.learningRecordsNone)
        else
          for (final item in vocabulary)
            _VocabularyRow(
              item: item,
              learningLanguage: record.learningLanguage,
              uiLanguage: uiLanguage,
              used: record.usedVocabularyIds.contains(item.id),
            ),
      ],
    );
  }
}

class _VocabularyRow extends StatelessWidget {
  const _VocabularyRow({
    required this.item,
    required this.learningLanguage,
    required this.uiLanguage,
    required this.used,
  });

  final ScenarioVocabulary item;
  final LearningLanguage learningLanguage;
  final LearningLanguage uiLanguage;
  final bool used;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final theme = Theme.of(context);
    final term = item.terms[learningLanguage] ?? '';
    final translation = item.terms[uiLanguage];
    return Padding(
      padding: const EdgeInsets.only(bottom: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(
            used
                ? Icons.check_circle_rounded
                : Icons.radio_button_unchecked_rounded,
            size: 18,
            color: used
                ? theme.colorScheme.primary
                : theme.colorScheme.onSurfaceVariant,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(term),
                if (translation != null && translation != term)
                  Text(translation, style: theme.textTheme.bodySmall),
              ],
            ),
          ),
          const SizedBox(width: 8),
          Text(
            used
                ? l10n.learningRecordsVocabularyUsed
                : l10n.learningRecordsVocabularyPresented,
            style: theme.textTheme.bodySmall,
          ),
        ],
      ),
    );
  }
}
