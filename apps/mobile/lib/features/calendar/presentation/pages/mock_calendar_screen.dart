import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';

class MockCalendarScreen extends StatefulWidget {
  const MockCalendarScreen({super.key});

  @override
  State<MockCalendarScreen> createState() => _MockCalendarScreenState();
}

class _MockCalendarScreenState extends State<MockCalendarScreen> {
  DateTime _selectedDate = DateUtils.dateOnly(DateTime.now());

  @override
  Widget build(BuildContext context) => AppScaffold(
    title: context.l10n.calendarTitle,
    headerIcon: Icons.calendar_month_rounded,
    homeButton: true,
    showNavigation: true,
    navigationIndex: 2,
    settingsPath: '/settings',
    child: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        AppCard(
          padding: const EdgeInsets.all(8),
          child: CalendarDatePicker(
            initialDate: _selectedDate,
            firstDate: DateTime(2020),
            lastDate: DateTime(2035),
            onDateChanged: (date) =>
                setState(() => _selectedDate = DateUtils.dateOnly(date)),
          ),
        ),
        const SizedBox(height: 16),
        SectionTitle(
          MaterialLocalizations.of(context).formatFullDate(_selectedDate),
        ),
        AppCard(
          child: Text(
            context.l10n.calendarNoFeedback,
            textAlign: TextAlign.center,
          ),
        ),
      ],
    ),
  );
}
