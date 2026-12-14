import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/chat/application/chat_cubit.dart'
    show createChatId;
import 'package:halolang/features/setting/domain/contact_gateway.dart';

class ContactScreen extends StatefulWidget {
  const ContactScreen({required this.gateway, super.key});

  final ContactGateway gateway;

  @override
  State<ContactScreen> createState() => _ContactScreenState();
}

class _ContactScreenState extends State<ContactScreen> {
  final _form = GlobalKey<FormState>();
  final _message = TextEditingController();
  final _email = TextEditingController();
  ContactCategory? _category;
  ContactSubmission? _lastSubmission;
  String? _lastKey;
  bool _sending = false;
  bool _accepted = false;
  ContactFailure? _failure;

  @override
  void dispose() {
    _message.dispose();
    _email.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final category = _category;
    if (_sending ||
        _form.currentState?.validate() != true ||
        category == null) {
      return;
    }
    final email = _email.text.trim();
    final submission = (
      category: category,
      message: _message.text.trim(),
      replyTo: email.isEmpty ? null : email,
    );
    final key =
        (submission == _lastSubmission ? _lastKey : null) ?? createChatId();
    _lastKey = key;
    _lastSubmission = submission;
    setState(() {
      _sending = true;
      _failure = null;
    });
    try {
      await widget.gateway.submit(key, submission);
      if (!mounted) return;
      _message.clear();
      _email.clear();
      _lastSubmission = null;
      _lastKey = null;
      setState(() => _accepted = true);
    } on ContactFailure catch (failure) {
      if (mounted) setState(() => _failure = failure);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AppScaffold(
      title: l10n.mockContact,
      backButton: true,
      child: _accepted
          ? Center(child: Text(l10n.contactAccepted))
          : Form(
              key: _form,
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
                children: [
                  AppCard(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 16),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SectionTitle(l10n.mockCategory),
                        DropdownButtonFormField<ContactCategory>(
                          isExpanded: true,
                          hint: Text(l10n.mockSelect),
                          items: [
                            for (final category in ContactCategory.values)
                              DropdownMenuItem(
                                value: category,
                                child: Text(
                                  l10n.mockContactCategory(category.label),
                                ),
                              ),
                          ],
                          onChanged: _sending
                              ? null
                              : (value) => _category = value,
                          validator: (value) =>
                              value == null ? l10n.contactInvalid : null,
                        ),
                        SectionTitle(l10n.mockContactBody),
                        TextFormField(
                          controller: _message,
                          enabled: !_sending,
                          minLines: 4,
                          maxLines: 10,
                          maxLength: 2000,
                          validator: (value) {
                            final text = value?.trim() ?? '';
                            return text.isEmpty || text.runes.length > 2000
                                ? l10n.contactInvalid
                                : null;
                          },
                          decoration: InputDecoration(
                            hintText: l10n.mockContactHint,
                          ),
                        ),
                        SectionTitle(l10n.mockReplyEmail),
                        TextFormField(
                          controller: _email,
                          enabled: !_sending,
                          keyboardType: TextInputType.emailAddress,
                          validator: (value) {
                            final raw = value ?? '';
                            final email = raw.trim();
                            if (RegExp(r'[\x00-\x1f\x7f-\x9f]').hasMatch(raw)) {
                              return l10n.contactInvalid;
                            }
                            return email.isEmpty ||
                                    (utf8.encode(email).length <= 254 &&
                                        RegExp(
                                          r'^[^\s@]+@[^\s@]+\.[^\s@]+$',
                                        ).hasMatch(email))
                                ? null
                                : l10n.contactInvalid;
                          },
                          decoration: InputDecoration(
                            hintText: l10n.mockEmailHint,
                            helperText: l10n.mockReplyHint,
                            helperMaxLines: 4,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 12),
                  Text(l10n.mockContactSafety),
                  const SizedBox(height: 12),
                  if (_failure case final failure?)
                    InlineError(switch (failure) {
                      ContactFailure.invalid => l10n.contactInvalid,
                      ContactFailure.rateLimited => l10n.chatRateLimited,
                      ContactFailure.unavailable => l10n.contactFailed,
                    }),
                  PrimaryActionButton(
                    label: _sending ? l10n.startupSaving : l10n.mockSend,
                    onPressed: _sending ? null : _submit,
                  ),
                ],
              ),
            ),
    );
  }
}
