import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/features/terms/presentation/widgets/terms_content.dart';

class MockTermsScreen extends StatefulWidget {
  const MockTermsScreen({this.readOnly = false, super.key});

  final bool readOnly;

  @override
  State<MockTermsScreen> createState() => _MockTermsScreenState();
}

class _MockTermsScreenState extends State<MockTermsScreen> {
  bool _isAdultConfirmed = false;

  @override
  Widget build(BuildContext context) => TermsContent(
    readOnly: widget.readOnly,
    notice: context.l10n.mockDocumentNotice,
    adultConfirmationLabel: context.l10n.termsAdultConfirmation,
    isAdultConfirmed: _isAdultConfirmed,
    onAdultConfirmationChanged: (value) =>
        setState(() => _isAdultConfirmed = value),
    terms: context.l10n.mockTermsBody,
    privacy: context.l10n.mockPrivacyBody,
    onAgree: _isAdultConfirmed ? () => context.go('/initial-settings') : null,
    onDecline: () => showMockNotice(context),
  );
}
