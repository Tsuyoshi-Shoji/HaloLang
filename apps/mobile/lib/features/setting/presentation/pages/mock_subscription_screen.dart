import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockSubscriptionScreen extends StatelessWidget {
  const MockSubscriptionScreen({super.key});

  @override
  Widget build(BuildContext context) => MockScaffold(
    title: context.l10n.mockSubscription,
    child: ListView(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
      children: [
        Text(context.l10n.mockPriceNotice),
        const SizedBox(height: 12),
        for (final plan in MockPlan.values)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: MockPlanCard(plan: plan),
          ),
      ],
    ),
  );
}

class MockPlanDetailScreen extends StatelessWidget {
  const MockPlanDetailScreen({required this.plan, super.key});

  final MockPlan plan;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return MockScaffold(
      title: l10n.mockPlanDetail,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
        children: [
          Text(l10n.mockPriceNotice),
          const SizedBox(height: 12),
          MockPlanCard(plan: plan, details: true),
          MockSectionTitle(l10n.mockContractStatus),
          Text(l10n.mockContractUnverified),
          const SizedBox(height: 12),
          TextButton(
            onPressed: () => showMockNotice(context),
            child: Text(l10n.mockRestore),
          ),
          const SizedBox(height: 16),
          Text(l10n.mockRenewalNotice),
          TextButton(
            onPressed: () => context.push('/legal'),
            child: Text(l10n.mockCommercialLaw),
          ),
        ],
      ),
    );
  }
}

class MockPlanCard extends StatelessWidget {
  const MockPlanCard({required this.plan, this.details = false, super.key});

  final MockPlan plan;
  final bool details;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = Theme.of(context).colorScheme;
    return MockCard(
      highlighted: plan == MockPlan.premium,
      padding: const EdgeInsets.all(16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 12,
            runSpacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Icon(plan.icon, color: colors.primary, size: 32),
              Text(
                plan.label(l10n),
                style: Theme.of(
                  context,
                ).textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w700),
              ),
              if (plan == MockPlan.premium)
                Chip(
                  backgroundColor: colors.primary,
                  side: BorderSide.none,
                  label: Text(
                    l10n.mockRecommended,
                    style: TextStyle(color: colors.onPrimary),
                  ),
                ),
            ],
          ),
          const SizedBox(height: 12),
          Text(plan.description(l10n)),
          Text(l10n.subscriptionChatConditions),
          if (plan != MockPlan.free) ...[
            const SizedBox(height: 12),
            Align(
              alignment: Alignment.centerRight,
              child: Text(
                plan.price(l10n),
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                  color: colors.primary,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ],
          const SizedBox(height: 12),
          for (final feature in plan.features(l10n).split('\n'))
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Icon(Icons.circle, size: 6, color: colors.primary),
                  ),
                  const SizedBox(width: 8),
                  Expanded(child: Text(feature)),
                ],
              ),
            ),
          if (!details)
            Align(
              alignment: Alignment.centerRight,
              child: OutlinedButton(
                onPressed: () => context.push('/plans/${plan.name}'),
                child: Text(l10n.mockViewDetails),
              ),
            ),
        ],
      ),
    );
  }
}
