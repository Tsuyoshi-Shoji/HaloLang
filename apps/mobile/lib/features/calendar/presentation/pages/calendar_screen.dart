import 'dart:async';

import 'package:flutter/material.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/feedback/domain/conversation_feedback.dart';
import 'package:halolang/features/feedback/presentation/widgets/feedback_details.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/l10n/app_localizations.dart';
import 'package:intl/intl.dart' as intl;

class CalendarScreen extends StatefulWidget {
  const CalendarScreen({
    required this.fetchEntitlement,
    this.repository,
    this.showCalls = false,
    super.key,
  });

  final FeedbackRepository? repository;
  final FetchEntitlementUseCase fetchEntitlement;
  final bool showCalls;

  @override
  State<CalendarScreen> createState() => _CalendarScreenState();
}

class _CalendarScreenState extends State<CalendarScreen> {
  late DateTime _month;
  late DateTime _selectedDate;
  Map<DateTime, DailyFeedback> _entries = const {};
  FeedbackFailure? _failure;
  bool _loading = true;
  bool _busy = false;
  bool _canGenerate = false;
  int _loadRevision = 0;
  StreamSubscription<void>? _feedbackInvalidations;

  @override
  void initState() {
    super.initState();
    final today = DateTime.now();
    _month = DateTime(today.year, today.month);
    _selectedDate = DateTime(today.year, today.month, today.day);
    final repository = widget.repository;
    if (repository is DailyFeedbackInvalidation) {
      final invalidation = repository as DailyFeedbackInvalidation;
      _feedbackInvalidations = invalidation.dailyFeedbackInvalidations.listen((
        _,
      ) {
        if (!mounted) return;
        setState(() {
          _entries = const {};
          _loadRevision++;
        });
        unawaited(_loadMonth());
      });
    }
    unawaited(_loadMonth());
  }

  @override
  void dispose() {
    _feedbackInvalidations?.cancel();
    super.dispose();
  }

  Future<void> _loadMonth() async {
    final revision = ++_loadRevision;
    final month = _month;
    final repository = widget.repository;
    if (repository == null) {
      setState(() {
        _loading = false;
        _failure = FeedbackFailure.unavailable;
      });
      return;
    }
    setState(() {
      _loading = true;
      _failure = null;
    });
    try {
      final entries = await repository.loadMonth(month);
      final entitlement = await widget.fetchEntitlement();
      if (!mounted || revision != _loadRevision) return;
      setState(() {
        _entries = entries;
        _canGenerate =
            entitlement is Success<Plan> &&
            hasPaidSubscription(entitlement.value);
        _loading = false;
      });
    } on FeedbackFailure catch (failure) {
      if (!mounted || revision != _loadRevision) return;
      setState(() {
        _failure = failure;
        _loading = false;
      });
    }
  }

  Future<void> _generateChatFeedback() async {
    final repository = widget.repository;
    if (repository == null || _busy) return;
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.calendarChatHeading),
        content: Text(l10n.calendarChatFeedbackConsent),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          FilledButton(
            onPressed: _canGenerate ? () => Navigator.pop(context, true) : null,
            child: Text(l10n.calendarGenerateChatFeedback),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) return;
    setState(() {
      _busy = true;
      _failure = null;
    });
    final revision = _loadRevision;
    try {
      final feedback = await repository.generateChatForDay(
        date: _selectedDate,
        startAt: DateTime(
          _selectedDate.year,
          _selectedDate.month,
          _selectedDate.day,
        ),
        endAt: DateTime(
          _selectedDate.year,
          _selectedDate.month,
          _selectedDate.day + 1,
        ),
      );
      if (!mounted || revision != _loadRevision) return;
      setState(() {
        _entries = {
          ..._entries,
          _dateOnly(_selectedDate): DailyFeedback(
            date: _dateOnly(_selectedDate),
            chat: feedback,
            call: _entries[_dateOnly(_selectedDate)]?.call,
          ),
        };
      });
    } on FeedbackFailure catch (failure) {
      if (mounted) setState(() => _failure = failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _deleteFeedback(DailyFeedbackKind kind) async {
    final repository = widget.repository;
    if (repository == null || _busy) return;
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.calendarDeleteFeedback),
        content: Text(l10n.calendarDeleteFeedbackConfirmation),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(MaterialLocalizations.of(context).cancelButtonLabel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(l10n.calendarDeleteFeedback),
          ),
        ],
      ),
    );
    if (!mounted || confirmed != true) return;
    setState(() {
      _busy = true;
      _failure = null;
    });
    try {
      await repository.deleteDaily(_selectedDate, kind);
      if (!mounted) return;
      final old = _entries[_dateOnly(_selectedDate)];
      setState(() {
        if (old == null ||
            (kind == DailyFeedbackKind.chat && old.call == null) ||
            (kind == DailyFeedbackKind.call && old.chat == null)) {
          _entries = {..._entries}..remove(_dateOnly(_selectedDate));
        } else {
          _entries = {
            ..._entries,
            _dateOnly(_selectedDate): DailyFeedback(
              date: _dateOnly(_selectedDate),
              chat: kind == DailyFeedbackKind.chat ? null : old.chat,
              call: kind == DailyFeedbackKind.call ? null : old.call,
            ),
          };
        }
      });
    } on FeedbackFailure catch (failure) {
      if (mounted) setState(() => _failure = failure);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _changeMonth(int offset) {
    if (_busy) return;
    setState(() {
      _month = DateTime(_month.year, _month.month + offset);
      _selectedDate = DateTime(_month.year, _month.month, 1);
    });
    unawaited(_loadMonth());
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final selected = _entries[_dateOnly(_selectedDate)];
    return AppScaffold(
      title: l10n.calendarTitle,
      headerIcon: Icons.calendar_month_rounded,
      homeButton: true,
      showNavigation: true,
      showCallNavigation: widget.showCalls,
      navigationIndex: 2,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
        children: [
          _CalendarMonth(
            month: _month,
            selectedDate: _selectedDate,
            entries: _entries,
            onMonthChanged: _changeMonth,
            onDateSelected: (date) {
              if (!_busy) setState(() => _selectedDate = date);
            },
          ),
          const SizedBox(height: 16),
          Text(
            MaterialLocalizations.of(context).formatFullDate(_selectedDate),
            style: Theme.of(
              context,
            ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
          ),
          if (_loading) const LinearProgressIndicator(),
          if (_failure case final failure?) ...[
            const SizedBox(height: 8),
            InlineError(_failureMessage(l10n, failure)),
            TextButton(
              onPressed: _busy ? null : _loadMonth,
              child: Text(l10n.chatRetry),
            ),
          ],
          const SizedBox(height: 8),
          _DailyFeedbackSection(
            title: l10n.calendarChatHeading,
            feedback: selected?.chat,
            onDelete: selected?.chat == null
                ? null
                : () => _deleteFeedback(DailyFeedbackKind.chat),
          ),
          if (widget.repository != null) ...[
            const SizedBox(height: 8),
            FilledButton.icon(
              onPressed: _busy || !_canGenerate ? null : _generateChatFeedback,
              icon: _busy
                  ? const SizedBox.square(
                      dimension: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.refresh_rounded),
              label: Text(l10n.calendarGenerateChatFeedback),
            ),
            if (!_canGenerate)
              Padding(
                padding: const EdgeInsets.only(top: 8),
                child: Text(l10n.feedbackPlanRequired),
              ),
          ],
          const SizedBox(height: 12),
          _DailyFeedbackSection(
            title: l10n.calendarCallHeading,
            feedback: selected?.call,
            onDelete: selected?.call == null
                ? null
                : () => _deleteFeedback(DailyFeedbackKind.call),
          ),
          if (selected?.chat == null && selected?.call == null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(l10n.calendarNoFeedback, textAlign: TextAlign.center),
            ),
        ],
      ),
    );
  }

  String _failureMessage(AppLocalizations l10n, FeedbackFailure failure) =>
      switch (failure) {
        FeedbackFailure.insufficientMaterial => l10n.feedbackInsufficient,
        FeedbackFailure.rateLimited => l10n.chatQuotaExceeded,
        FeedbackFailure.conflict => l10n.chatRequestConflict,
        FeedbackFailure.safetyBlocked => l10n.chatSafetyBlocked,
        FeedbackFailure.planRequired => l10n.feedbackPlanRequired,
        FeedbackFailure.unavailable => l10n.calendarUnavailable,
      };
}

class _CalendarMonth extends StatelessWidget {
  const _CalendarMonth({
    required this.month,
    required this.selectedDate,
    required this.entries,
    required this.onMonthChanged,
    required this.onDateSelected,
  });

  final DateTime month;
  final DateTime selectedDate;
  final Map<DateTime, DailyFeedback> entries;
  final ValueChanged<int> onMonthChanged;
  final ValueChanged<DateTime> onDateSelected;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final material = MaterialLocalizations.of(context);
    final firstWeekday = material.firstDayOfWeekIndex;
    final weekdays = [
      for (var index = 0; index < 7; index++)
        material.narrowWeekdays[(firstWeekday + index) % 7],
    ];
    final firstDay = DateTime(month.year, month.month, 1);
    final offset = (firstDay.weekday % 7 - firstWeekday + 7) % 7;
    final dayCount = DateTime(month.year, month.month + 1, 0).day;
    final cellCount = ((offset + dayCount + 6) ~/ 7) * 7;
    return AppCard(
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 16),
      child: Column(
        children: [
          Row(
            children: [
              IconButton(
                tooltip: l10n.calendarPreviousMonth,
                onPressed: () => onMonthChanged(-1),
                icon: const Icon(Icons.chevron_left_rounded),
              ),
              Expanded(
                child: Text(
                  intl.DateFormat.yMMMM(l10n.localeName).format(month),
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              IconButton(
                tooltip: l10n.calendarNextMonth,
                onPressed: () => onMonthChanged(1),
                icon: const Icon(Icons.chevron_right_rounded),
              ),
            ],
          ),
          GridView.builder(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            itemCount: 7 + cellCount,
            gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
              crossAxisCount: 7,
              mainAxisExtent: 44,
            ),
            itemBuilder: (context, index) {
              if (index < 7) {
                return Center(
                  child: Text(
                    weekdays[index],
                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                      color: Theme.of(context).colorScheme.onSurfaceVariant,
                    ),
                  ),
                );
              }
              final cellIndex = index - 7;
              final day = cellIndex - offset + 1;
              if (day < 1 || day > dayCount) return const SizedBox.shrink();
              final date = DateTime(month.year, month.month, day);
              final selected = DateUtils.isSameDay(date, selectedDate);
              final hasFeedback = entries.containsKey(_dateOnly(date));
              final colors = Theme.of(context).colorScheme;
              return Semantics(
                button: true,
                selected: selected,
                label: MaterialLocalizations.of(context).formatMediumDate(date),
                child: InkWell(
                  borderRadius: BorderRadius.circular(24),
                  onTap: () => onDateSelected(date),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Container(
                        width: 30,
                        height: 30,
                        alignment: Alignment.center,
                        decoration: BoxDecoration(
                          color: selected ? colors.primaryContainer : null,
                          shape: BoxShape.circle,
                        ),
                        child: Text(
                          '$day',
                          style: TextStyle(
                            color: selected
                                ? colors.onPrimaryContainer
                                : colors.onSurface,
                            fontWeight: selected ? FontWeight.w700 : null,
                          ),
                        ),
                      ),
                      const SizedBox(height: 2),
                      Container(
                        width: 4,
                        height: 4,
                        decoration: BoxDecoration(
                          color: hasFeedback
                              ? colors.primary
                              : colors.surface.withValues(alpha: 0),
                          shape: BoxShape.circle,
                        ),
                      ),
                    ],
                  ),
                ),
              );
            },
          ),
        ],
      ),
    );
  }
}

class _DailyFeedbackSection extends StatelessWidget {
  const _DailyFeedbackSection({
    required this.title,
    required this.feedback,
    required this.onDelete,
  });

  final String title;
  final ConversationFeedback? feedback;
  final VoidCallback? onDelete;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final feedback = this.feedback;
    return AppCard(
      padding: const EdgeInsets.fromLTRB(16, 8, 8, 12),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title,
                  style: Theme.of(context).textTheme.titleMedium?.copyWith(
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (onDelete != null)
                IconButton(
                  tooltip: l10n.calendarDeleteFeedback,
                  onPressed: onDelete,
                  icon: const Icon(Icons.delete_outline_rounded),
                ),
            ],
          ),
          if (feedback == null)
            Text(l10n.calendarNoFeedback)
          else
            FeedbackDetails(feedback: feedback),
        ],
      ),
    );
  }
}

DateTime _dateOnly(DateTime value) =>
    DateTime(value.year, value.month, value.day);
