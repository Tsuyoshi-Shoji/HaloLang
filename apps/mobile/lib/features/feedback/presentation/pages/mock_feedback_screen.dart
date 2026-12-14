import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockFeedbackScreen extends StatelessWidget {
  const MockFeedbackScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return MockScaffold(
      title: l10n.mockFeedback,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
        children: [
          Text(
            l10n.mockReviewConversation,
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          const SizedBox(height: 8),
          Text(l10n.mockFeedbackDate),
          const SizedBox(height: 16),
          Text(l10n.mockFeedbackNotice),
          const SizedBox(height: 12),
          const MockCard(
            padding: EdgeInsets.all(16),
            child: _FeedbackRatings(),
          ),
          MockSectionTitle(l10n.mockFeedback),
          Text(l10n.mockFeedbackSummary),
          MockSectionTitle(l10n.mockHints),
          MockCard(child: Text(l10n.mockFeedbackHints)),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            onPressed: () => showMockNotice(context),
            icon: const Icon(Icons.delete_outline_rounded),
            label: Text(l10n.mockDeleteFeedback),
          ),
        ],
      ),
    );
  }
}

class _FeedbackRatings extends StatelessWidget {
  const _FeedbackRatings();

  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, constraints) {
      final l10n = context.l10n;
      final colors = Theme.of(context).colorScheme;
      const scores = [4, 3, 4, 3, 4];
      const axes = ['vocabulary', 'structure', 'clarity', 'grammar', 'natural'];
      final sideBySide =
          constraints.maxWidth >= 300 &&
          MediaQuery.textScalerOf(context).scale(14) <= 18;
      final chart = ExcludeSemantics(
        child: SizedBox(
          width: sideBySide ? 128 : 200,
          height: sideBySide ? 128 : 180,
          child: CustomPaint(
            painter: _RadarPainter(
              values: scores,
              accent: colors.primary,
              grid: colors.outlineVariant,
            ),
          ),
        ),
      );
      final ratings = Column(
        children: [
          for (var i = 0; i < axes.length; i++)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(
                children: [
                  Expanded(child: Text(l10n.mockFeedbackAxis(axes[i]))),
                  const SizedBox(width: 12),
                  Text(
                    l10n.mockScore(scores[i]),
                    style: TextStyle(
                      color: colors.primary,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            ),
        ],
      );
      return sideBySide
          ? Row(
              children: [
                chart,
                const SizedBox(width: 12),
                Expanded(child: ratings),
              ],
            )
          : Column(children: [chart, ratings]);
    },
  );
}

class _RadarPainter extends CustomPainter {
  const _RadarPainter({
    required this.values,
    required this.accent,
    required this.grid,
  });

  final List<int> values;
  final Color accent;
  final Color grid;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) * .44;
    Offset point(int axis, double scale) {
      final angle = -math.pi / 2 + axis * math.pi * 2 / values.length;
      return center + Offset(math.cos(angle), math.sin(angle)) * radius * scale;
    }

    final gridPaint = Paint()
      ..color = grid
      ..style = PaintingStyle.stroke;
    for (var level = 1; level <= 5; level++) {
      final path = Path();
      for (var axis = 0; axis < values.length; axis++) {
        final position = point(axis, level / 5);
        if (axis == 0) {
          path.moveTo(position.dx, position.dy);
        } else {
          path.lineTo(position.dx, position.dy);
        }
      }
      canvas.drawPath(path..close(), gridPaint);
    }
    final result = Path();
    for (var axis = 0; axis < values.length; axis++) {
      canvas.drawLine(center, point(axis, 1), gridPaint);
      final position = point(axis, values[axis] / 5);
      if (axis == 0) {
        result.moveTo(position.dx, position.dy);
      } else {
        result.lineTo(position.dx, position.dy);
      }
      canvas.drawCircle(position, 4, Paint()..color = accent);
    }
    result.close();
    canvas.drawPath(result, Paint()..color = accent.withValues(alpha: .22));
    canvas.drawPath(
      result,
      Paint()
        ..color = accent
        ..strokeWidth = 2
        ..style = PaintingStyle.stroke,
    );
  }

  @override
  bool shouldRepaint(_RadarPainter oldDelegate) =>
      oldDelegate.accent != accent || oldDelegate.grid != grid;
}
