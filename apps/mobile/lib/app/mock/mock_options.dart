import 'package:flutter/material.dart';
import 'package:halolang/l10n/app_localizations.dart';

export 'package:halolang/core/models/learning_preferences.dart'
    show LearningLanguage, ConversationMode;
export 'package:halolang/core/presentation/learning_preferences_presentation.dart';

final mockSampleBirthDate = DateTime(1995, 1, 1);

enum MockPlan { free, standard, premium }

extension PlanPresentation on MockPlan {
  String label(AppLocalizations l10n) => switch (this) {
    MockPlan.free => l10n.mockFree,
    MockPlan.standard => l10n.mockStandard,
    MockPlan.premium => l10n.mockPremium,
  };

  String description(AppLocalizations l10n) => switch (this) {
    MockPlan.free => l10n.mockFreeDescription,
    MockPlan.standard => l10n.mockStandardDescription,
    MockPlan.premium => l10n.mockPremiumDescription,
  };

  String features(AppLocalizations l10n) => switch (this) {
    MockPlan.free => l10n.mockFreeFeatures,
    MockPlan.standard => l10n.mockStandardFeatures,
    MockPlan.premium => l10n.mockPremiumFeatures,
  };

  String price(AppLocalizations l10n) => switch (this) {
    MockPlan.free => l10n.mockFree,
    MockPlan.standard => l10n.mockStandardPrice,
    MockPlan.premium => l10n.mockPremiumPrice,
  };

  IconData get icon => switch (this) {
    MockPlan.free => Icons.card_giftcard_rounded,
    MockPlan.standard => Icons.layers_outlined,
    MockPlan.premium => Icons.workspace_premium_outlined,
  };
}
