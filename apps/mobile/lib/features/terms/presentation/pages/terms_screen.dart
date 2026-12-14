import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/splash/presentation/bloc/startup_bloc.dart';
import 'package:halolang/features/terms/presentation/bloc/terms_cubit.dart';
import 'package:halolang/features/terms/presentation/widgets/terms_content.dart';
import 'package:halolang/l10n/app_localizations.dart';

class TermsScreen extends StatefulWidget {
  const TermsScreen({this.readOnly = false, super.key});

  final bool readOnly;

  @override
  State<TermsScreen> createState() => _TermsScreenState();
}

class _TermsScreenState extends State<TermsScreen> {
  String? _languageCode;
  bool _isAdultConfirmed = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final code = Localizations.localeOf(context).languageCode;
    if (_languageCode != code) {
      _languageCode = code;
      _isAdultConfirmed = false;
      context.read<TermsCubit>().load(code);
    }
  }

  Future<void> _decline() async {
    if (context.read<TermsCubit>().state.saveStatus ==
        OperationStatus.loading) {
      return;
    }
    if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) {
      await SystemNavigator.pop();
    } else if (mounted) {
      // iOS と Web はプロセスを強制終了せず、未同意の画面に留める。
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          content: Text(AppLocalizations.of(context).termsDeclined),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(context).pop(),
              child: Text(AppLocalizations.of(context).startupClose),
            ),
          ],
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) => BlocConsumer<TermsCubit, TermsState>(
    listenWhen: (previous, current) =>
        previous.saveStatus != current.saveStatus &&
        current.saveStatus == OperationStatus.success,
    listener: (context, state) =>
        context.read<StartupBloc>().add(const StartupEvent.stepCompleted()),
    builder: (context, state) {
      final l10n = AppLocalizations.of(context);
      return PopScope(
        canPop: widget.readOnly,
        onPopInvokedWithResult: (didPop, result) {
          if (!didPop && !widget.readOnly) _decline();
        },
        child: TermsContent(
          readOnly: widget.readOnly,
          notice: l10n.termsDraftNotice,
          adultConfirmationLabel: l10n.termsAdultConfirmation,
          isAdultConfirmed: _isAdultConfirmed,
          onAdultConfirmationChanged: (value) =>
              setState(() => _isAdultConfirmed = value),
          terms: state.documents?.terms,
          privacy: state.documents?.privacy,
          isLoading: state.loadStatus == OperationStatus.loading,
          isSaving: state.saveStatus == OperationStatus.loading,
          loadError: state.loadStatus == OperationStatus.failure
              ? l10n.termsLoadError
              : null,
          saveError: state.saveStatus == OperationStatus.failure
              ? l10n.startupSaveError
              : null,
          onRetry: () => context.read<TermsCubit>().load(
            Localizations.localeOf(context).languageCode,
          ),
          onAgree:
              state.loadStatus == OperationStatus.success && _isAdultConfirmed
              ? () => context.read<TermsCubit>().accept(
                  isAdultConfirmed: _isAdultConfirmed,
                )
              : null,
          onDecline: _decline,
        ),
      );
    },
  );
}
