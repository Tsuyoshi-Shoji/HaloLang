import 'package:flutter/material.dart';
import 'package:halolang/l10n/app_localizations.dart';

/// 公開窓口の案内だけを行い、請求コードの発行や外部送信は行わない。
class SupportEmailScreen extends StatelessWidget {
  const SupportEmailScreen({required this.email, super.key});

  final String email;

  static final _localPart = RegExp(r"^[A-Za-z0-9.!$'*+^_`{|}~-]+$");
  static final _label = RegExp(r'^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$');

  /// 公開サイトと同様に単一のアドレスだけを許可する。受信確認は別途必要。
  static bool isValid(String email) {
    if (email.length > 254) return false;
    final parts = email.split('@');
    if (parts.length != 2) return false;
    final local = parts.first;
    if (local.length > 64 ||
        local.startsWith('.') ||
        local.endsWith('.') ||
        local.contains('..') ||
        !_localPart.hasMatch(local)) {
      return false;
    }
    final labels = parts.last.split('.');
    return labels.length >= 2 &&
        labels.every((label) => label.length <= 63 && _label.hasMatch(label));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(l10n.privacyRequestTitle)),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(24),
          children: [
            if (isValid(email)) ...[
              Text(l10n.supportEmailInstructions),
              const SizedBox(height: 16),
              SelectableText(
                email,
                textDirection: TextDirection.ltr,
                style: Theme.of(context).textTheme.titleMedium,
              ),
            ] else
              Text(l10n.privacyRequestUnavailable),
          ],
        ),
      ),
    );
  }
}
