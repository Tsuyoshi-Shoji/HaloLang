import 'package:flutter/widgets.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';

/// UI 表示言語から場面カードの表示言語を決める。未対応の言語は英語にする。
SceneDisplayLanguage sceneDisplayLanguageOf(BuildContext context) =>
    switch (Localizations.localeOf(context).languageCode) {
      'ja' => SceneDisplayLanguage.ja,
      'zh' => SceneDisplayLanguage.zhHans,
      'ko' => SceneDisplayLanguage.ko,
      _ => SceneDisplayLanguage.en,
    };
