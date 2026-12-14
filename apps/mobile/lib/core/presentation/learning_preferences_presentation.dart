import 'package:flutter/material.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/l10n/app_localizations.dart';

extension AppLocalization on BuildContext {
  AppLocalizations get l10n => AppLocalizations.of(this);
}

extension LanguagePresentation on LearningLanguage {
  String avatarAsset({bool female = false}) =>
      'assets/images/mock/${name}_${female ? 'female' : 'male'}.png';

  AppLocalizations get samples => lookupAppLocalizations(
    this == LearningLanguage.zh
        ? const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans')
        : Locale(name),
  );

  String label(AppLocalizations l10n) => switch (this) {
    LearningLanguage.ja => l10n.mockJapanese,
    LearningLanguage.en => l10n.mockEnglish,
    LearningLanguage.zh => l10n.mockChinese,
    LearningLanguage.ko => l10n.mockKorean,
  };

  String get flag => switch (this) {
    LearningLanguage.ja => '🇯🇵',
    LearningLanguage.en => '🇺🇸',
    LearningLanguage.zh => '🇨🇳',
    LearningLanguage.ko => '🇰🇷',
  };
}

extension ModePresentation on ConversationMode {
  String label(AppLocalizations l10n) => switch (this) {
    ConversationMode.daily => l10n.mockDaily,
    ConversationMode.business => l10n.mockBusiness,
  };

  IconData get icon => switch (this) {
    ConversationMode.daily => Icons.coffee_outlined,
    ConversationMode.business => Icons.work_outline_rounded,
  };
}
