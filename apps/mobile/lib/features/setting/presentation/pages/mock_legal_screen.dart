import 'package:flutter/material.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockLegalScreen extends StatelessWidget {
  const MockLegalScreen({super.key});

  @override
  Widget build(BuildContext context) {
    const items = [
      ('seller', Icons.storefront_outlined),
      ('representative', Icons.person_outline_rounded),
      ('address', Icons.location_on_outlined),
      ('contact', Icons.mail_outline_rounded),
      ('price', Icons.layers_outlined),
      ('payment', Icons.credit_card_outlined),
      ('delivery', Icons.update_rounded),
      ('cancellation', Icons.event_busy_outlined),
      ('refund', Icons.info_outline_rounded),
    ];
    return MockScaffold(
      title: context.l10n.mockCommercialLaw,
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Text(context.l10n.mockDocumentNotice),
          const SizedBox(height: 20),
          MockCard(
            child: Column(
              children: [
                for (var i = 0; i < items.length; i++) ...[
                  if (i > 0) const Divider(height: 32),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: Theme.of(
                            context,
                          ).colorScheme.primaryContainer.withValues(alpha: .6),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Icon(
                          items[i].$2,
                          color: Theme.of(context).colorScheme.primary,
                        ),
                      ),
                      const SizedBox(width: 16),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              context.l10n.mockLegalHeading(items[i].$1),
                              style: const TextStyle(
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Text(context.l10n.mockLegalBody(items[i].$1)),
                          ],
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
