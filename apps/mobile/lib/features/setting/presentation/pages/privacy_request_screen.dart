import 'package:flutter/material.dart';
import 'package:halolang/core/models/unique_id.dart';
import 'package:halolang/features/setting/domain/privacy_request_gateway.dart';

void _reportGatewayContractViolation(String operation, Object error) {
  FlutterError.reportError(
    FlutterErrorDetails(
      exception: StateError(
        'PrivacyRequestGateway.$operation threw ${error.runtimeType}.',
      ),
      library: 'privacy request screen',
    ),
  );
}

class PrivacyRequestText {
  const PrivacyRequestText({
    required this.title,
    required this.instructions,
    required this.openForm,
    required this.issueCode,
    required this.codeInstructions,
    required this.caseNumber,
    required this.requestCode,
    required this.confirm,
    required this.confirmed,
    required this.failure,
  });

  final String title;
  final String instructions;
  final String openForm;
  final String issueCode;
  final String codeInstructions;
  final String caseNumber;
  final String requestCode;
  final String confirm;
  final String confirmed;
  final String Function(PrivacyRequestFailure failure) failure;
}

class PrivacyRequestScreen extends StatefulWidget {
  const PrivacyRequestScreen({
    required this.gateway,
    required this.text,
    required this.openForm,
    super.key,
  });

  final PrivacyRequestGateway gateway;
  final PrivacyRequestText text;
  final Future<bool> Function() openForm;

  @override
  State<PrivacyRequestScreen> createState() => _PrivacyRequestScreenState();
}

class _PrivacyRequestScreenState extends State<PrivacyRequestScreen> {
  final _caseNumber = TextEditingController();
  final _requestCode = TextEditingController();
  String? _lastCase;
  String? _lastCode;
  String? _key;
  String? _issuedCode;
  String? _message;
  bool _busy = false;

  @override
  void dispose() {
    _caseNumber.dispose();
    _requestCode.dispose();
    super.dispose();
  }

  Future<void> _issue() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _message = null;
      _issuedCode = null;
    });
    PrivacyRequestResult<PrivacyRequestCode>? result;
    try {
      result = await widget.gateway.issue();
    } catch (error) {
      _reportGatewayContractViolation('issue', error);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (!mounted) return;
    setState(() {
      switch (result) {
        case PrivacyRequestSuccess(value: final value):
          _issuedCode = value.code;
          _requestCode.text = value.code;
        case PrivacyRequestError(failure: final failure):
          _message = widget.text.failure(failure);
        case null:
          _message = widget.text.failure(PrivacyRequestFailure.unavailable);
      }
    });
  }

  Future<void> _confirm() async {
    if (_busy) return;
    final caseNumber = _caseNumber.text.trim();
    final code = _requestCode.text.trim();
    if (_lastCase != caseNumber || _lastCode != code) {
      _lastCase = caseNumber;
      _lastCode = code;
      _key = createUniqueId();
    }
    final key = _key;
    if (key == null) return;
    setState(() {
      _busy = true;
      _message = null;
    });
    PrivacyRequestResult<void>? result;
    try {
      result = await widget.gateway.confirm(
        caseNumber: caseNumber,
        requestCode: code,
        idempotencyKey: key,
      );
    } catch (error) {
      _reportGatewayContractViolation('confirm', error);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
    if (!mounted) return;
    setState(() {
      switch (result) {
        case PrivacyRequestSuccess():
          _message = widget.text.confirmed;
          _issuedCode = null;
          _requestCode.clear();
          _lastCode = null;
          _key = null;
        case PrivacyRequestError(failure: final failure):
          _message = widget.text.failure(failure);
        case null:
          _message = widget.text.failure(PrivacyRequestFailure.unavailable);
      }
    });
  }

  Future<void> _openForm() async {
    bool opened;
    try {
      opened = await widget.openForm();
    } catch (_) {
      opened = false;
    }
    if (!mounted || opened) return;
    setState(() {
      _message = widget.text.failure(PrivacyRequestFailure.unavailable);
    });
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: Text(widget.text.title)),
    body: ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Text(widget.text.instructions),
        FilledButton(
          onPressed: _busy ? null : _openForm,
          child: Text(widget.text.openForm),
        ),
        FilledButton(
          onPressed: _busy ? null : _issue,
          child: Text(widget.text.issueCode),
        ),
        if (_issuedCode case final code?) ...[
          Text(widget.text.codeInstructions),
          SelectableText(code),
        ],
        TextField(
          controller: _caseNumber,
          enabled: !_busy,
          decoration: InputDecoration(labelText: widget.text.caseNumber),
        ),
        TextField(
          controller: _requestCode,
          enabled: !_busy,
          autocorrect: false,
          enableSuggestions: false,
          decoration: InputDecoration(labelText: widget.text.requestCode),
        ),
        FilledButton(
          onPressed: _busy ? null : _confirm,
          child: Text(widget.text.confirm),
        ),
        if (_message case final message?) Text(message),
      ],
    ),
  );
}
