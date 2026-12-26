import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/features/terms/presentation/widgets/terms_content.dart';

class MockTermsScreen extends StatelessWidget {
  const MockTermsScreen({this.readOnly = false, super.key});

  final bool readOnly;

  @override
  Widget build(BuildContext context) => TermsContent(
    readOnly: readOnly,
    notice: context.l10n.mockDocumentNotice,
    terms: context.l10n.mockTermsBody,
    privacy: context.l10n.mockPrivacyBody,
    onAgree: readOnly ? null : () => context.go('/initial-settings'),
    onDecline: () => showMockNotice(context),
  );
}
