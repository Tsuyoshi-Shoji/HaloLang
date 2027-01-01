import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/features/calling/application/call_cubit.dart';
import 'package:halolang/features/calling/application/call_state.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:halolang/l10n/app_localizations.dart';

class CallScreen extends StatefulWidget {
  const CallScreen({this.selection, super.key});

  final CallSelection? selection;

  @override
  State<CallScreen> createState() => _CallScreenState();
}

class _CallScreenState extends State<CallScreen> with WidgetsBindingObserver {
  bool _isEnding = false;
  bool _isRequestingCall = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    final cubit = context.read<CallCubit>();
    final shouldStop =
        state == AppLifecycleState.paused ||
        state == AppLifecycleState.hidden ||
        (state == AppLifecycleState.inactive &&
            !cubit.isRequestingMicrophonePermission);
    if (shouldStop &&
        (cubit.state.status == CallStatus.active ||
            cubit.state.status == CallStatus.connecting ||
            cubit.state.status == CallStatus.ending)) {
      cubit.discardCallFeedback();
      unawaited(_endCall(popRoute: false));
    }
  }

  Future<void> _requestCall() async {
    if (_isRequestingCall) return;
    _isRequestingCall = true;
    try {
      await _requestCallOnce();
    } finally {
      _isRequestingCall = false;
    }
  }

  Future<void> _requestCallOnce() async {
    final cubit = context.read<CallCubit>();
    final usesOnDeviceSpeech = cubit.usesOnDeviceSpeech;
    final requiresStoredConsent = cubit.requiresStoredConsent;
    if (requiresStoredConsent) {
      final consent = await cubit.hasCurrentConsent();
      if (!mounted) return;
      if (consent is! Success<bool>) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(AppLocalizations.of(context).videoCallUnavailable),
          ),
        );
        return;
      }
      if (consent.value) {
        await cubit.startCall(selection: widget.selection);
        return;
      }
    }
    final approved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(AppLocalizations.of(context).videoCallTitle),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(AppLocalizations.of(context).videoCallMicrophoneRationale),
              const SizedBox(height: 12),
              Text(
                cubit.usesClosedTestCalls
                    ? AppLocalizations.of(context).videoCallClosedTestNotice
                    : cubit.usesQwenValidation
                    ? AppLocalizations.of(context).videoCallQwenValidationNotice
                    : usesOnDeviceSpeech
                    ? AppLocalizations.of(context).videoCallOnDeviceNotice
                    : AppLocalizations.of(context).videoCallRealtimeNotice,
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(AppLocalizations.of(context).videoCallCancel),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(
              requiresStoredConsent
                  ? AppLocalizations.of(context).videoCallConsentAgree
                  : AppLocalizations.of(context).videoCallStart,
            ),
          ),
        ],
      ),
    );
    if (approved == true && mounted) {
      if (requiresStoredConsent) {
        final saved = await cubit.acceptCurrentNotice();
        if (!mounted) return;
        if (saved is! Success<void>) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(AppLocalizations.of(context).videoCallUnavailable),
            ),
          );
          return;
        }
      }
      await cubit.startCall(selection: widget.selection);
    }
  }

  Future<void> _confirmEnd() async {
    final approved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(AppLocalizations.of(context).videoCallEndQuestion),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(AppLocalizations.of(context).videoCallContinue),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(AppLocalizations.of(context).videoCallEnd),
          ),
        ],
      ),
    );
    if (approved == true && mounted) {
      await _endCall();
    }
  }

  Future<void> _endCall({bool popRoute = true}) async {
    if (_isEnding) return;
    _isEnding = true;
    final confirmed = await context.read<CallCubit>().endCall();
    _isEnding = false;
    if (!mounted) return;
    if (!confirmed) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context).videoCallStopUnconfirmed),
        ),
      );
    } else if (context.read<CallCubit>().state.feedbackUploadFailed) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            AppLocalizations.of(context).calendarCallFeedbackFailed,
          ),
        ),
      );
    } else if (context.read<CallCubit>().state.feedbackInsufficient) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(AppLocalizations.of(context).callFeedbackInsufficient),
        ),
      );
    } else if (popRoute) {
      context.pop();
    }
  }

  Future<void> _toggleMicrophone(CallState state) => context
      .read<CallCubit>()
      .setMicrophoneEnabled(!state.isMicrophoneEnabled);

  Future<void> _openMicrophoneSettings() async {
    final opened = await context.read<CallCubit>().openMicrophoneSettings();
    if (!mounted || opened) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(AppLocalizations.of(context).videoCallSettingsFailure),
      ),
    );
  }

  Future<void> _setDisplayPreferences({
    bool? subtitles,
    bool? translation,
  }) async {
    final saved = await context.read<CallCubit>().setDisplayPreferences(
      subtitles: subtitles,
      translation: translation,
    );
    if (!mounted || saved) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(AppLocalizations.of(context).settingUnavailable)),
    );
  }

  @override
  Widget build(BuildContext context) => BlocBuilder<CallCubit, CallState>(
    builder: (context, state) {
      final l10n = AppLocalizations.of(context);
      final colors = Theme.of(context).colorScheme;
      final usesManualTurn = context.read<CallCubit>().requiresExplicitTurnEnd;
      final canLeave =
          state.status == CallStatus.ready || state.status == CallStatus.ended;
      final canRetry = context.read<CallCubit>().canRetry;
      final statusLabel = switch (state.status) {
        CallStatus.ready => l10n.videoCallStart,
        CallStatus.connecting => l10n.videoCallConnecting,
        CallStatus.active => l10n.videoCallConnected,
        CallStatus.ending => l10n.videoCallEnd,
        CallStatus.ended => l10n.videoCallEnded,
        CallStatus.failure =>
          canRetry ? l10n.videoCallStart : l10n.videoCallReturn,
      };
      return PopScope(
        canPop: canLeave,
        onPopInvokedWithResult: (didPop, result) {
          if (!didPop) unawaited(_confirmEnd());
        },
        child: Scaffold(
          appBar: AppBar(
            title: Text(l10n.videoCallTitle),
            leading: IconButton(
              tooltip: l10n.videoCallReturn,
              onPressed: canLeave ? () => context.pop() : _confirmEnd,
              icon: const Icon(Icons.arrow_back_rounded),
            ),
          ),
          body:
              state.status == CallStatus.connecting ||
                  state.status == CallStatus.ending
              ? _CallProgress(statusLabel: statusLabel)
              : SafeArea(
                  child: Padding(
                    padding: const EdgeInsets.all(20),
                    child: Column(
                      children: [
                        const Spacer(),
                        Icon(
                          Icons.graphic_eq_rounded,
                          size: 96,
                          color: colors.primary,
                        ),
                        const SizedBox(height: 16),
                        Text(
                          l10n.videoCallAssistant,
                          style: Theme.of(context).textTheme.headlineSmall,
                        ),
                        const SizedBox(height: 8),
                        Text(statusLabel),
                        if (state.status == CallStatus.active) ...[
                          const SizedBox(height: 8),
                          Text(_formatDuration(state.elapsedSeconds)),
                        ],
                        const SizedBox(height: 24),
                        if (state.subtitles) ...[
                          if (state.latestText case final String text)
                            Flexible(
                              child: SingleChildScrollView(
                                child: _TranscriptCard(
                                  role: l10n.videoCallAssistant,
                                  text: text,
                                  translationUnavailable:
                                      state.translation &&
                                      state.learningLanguage != null &&
                                      state.learningLanguage?.name !=
                                          Localizations.localeOf(
                                            context,
                                          ).languageCode,
                                ),
                              ),
                            )
                          else if (state.status == CallStatus.active)
                            Text(l10n.videoCallWaiting),
                        ],
                        if (state.status == CallStatus.active)
                          Wrap(
                            spacing: 8,
                            children: [
                              FilterChip(
                                label: Text(l10n.mockSubtitles),
                                selected: state.subtitles,
                                onSelected: state.preferencesSaving
                                    ? null
                                    : (value) => _setDisplayPreferences(
                                        subtitles: value,
                                      ),
                              ),
                              FilterChip(
                                label: Text(l10n.mockTranslation),
                                selected: state.translation,
                                onSelected:
                                    state.preferencesSaving || !state.subtitles
                                    ? null
                                    : (value) => _setDisplayPreferences(
                                        translation: value,
                                      ),
                              ),
                            ],
                          ),
                        if (state.safetyNotice) ...[
                          const SizedBox(height: 12),
                          Text(
                            l10n.videoCallSafetyBlocked,
                            style: TextStyle(color: colors.error),
                          ),
                        ],
                        if (state.failure
                            case final RealtimeCallFailureKind failure)
                          Padding(
                            padding: const EdgeInsets.only(top: 12),
                            child: Text(
                              _failureMessage(l10n, failure),
                              textAlign: TextAlign.center,
                              style: TextStyle(color: colors.error),
                            ),
                          ),
                        if (state.failure ==
                            RealtimeCallFailureKind.externalAiConsentRequired)
                          TextButton(
                            onPressed: () => context.push<bool>(
                              '/external-ai-consent-review',
                            ),
                            child: Text(l10n.externalAiConsentOpen),
                          ),
                        if (state.failure ==
                            RealtimeCallFailureKind
                                .microphonePermissionPermanentlyDenied)
                          TextButton(
                            onPressed: _openMicrophoneSettings,
                            child: Text(l10n.videoCallOpenSettings),
                          ),
                        if (state.feedbackUploadFailed)
                          Padding(
                            padding: const EdgeInsets.only(top: 12),
                            child: Column(
                              children: [
                                Text(
                                  l10n.calendarCallFeedbackFailed,
                                  style: TextStyle(color: colors.error),
                                ),
                                if (state.feedbackInsufficient)
                                  Padding(
                                    padding: const EdgeInsets.only(top: 12),
                                    child: Text(l10n.callFeedbackInsufficient),
                                  ),
                                TextButton(
                                  onPressed: _isEnding
                                      ? null
                                      : context
                                            .read<CallCubit>()
                                            .retryCallFeedback,
                                  child: Text(l10n.chatRetry),
                                ),
                              ],
                            ),
                          ),
                        const Spacer(),
                        if (state.status == CallStatus.ready ||
                            state.status == CallStatus.failure)
                          SizedBox(
                            width: double.infinity,
                            child: FilledButton.icon(
                              onPressed: canRetry
                                  ? _requestCall
                                  : () => _endCall(popRoute: true),
                              icon: const Icon(Icons.call_rounded),
                              label: Text(
                                canRetry
                                    ? l10n.videoCallStart
                                    : l10n.videoCallReturn,
                              ),
                            ),
                          )
                        else if (state.status == CallStatus.active)
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceEvenly,
                            children: [
                              _CallControl(
                                label: state.isMicrophoneEnabled
                                    ? usesManualTurn
                                          ? l10n.videoCallSendTurnAndMute
                                          : l10n.videoCallMicMute
                                    : l10n.videoCallMicUnmute,
                                icon: state.isMicrophoneEnabled
                                    ? Icons.mic_rounded
                                    : Icons.mic_off_rounded,
                                onPressed: () => _toggleMicrophone(state),
                              ),
                              _CallControl(
                                label: state.isSpeakerEnabled
                                    ? l10n.videoCallSpeakerOn
                                    : l10n.videoCallSpeakerOff,
                                icon: state.isSpeakerEnabled
                                    ? Icons.volume_up_rounded
                                    : Icons.phone_in_talk_rounded,
                                onPressed: () => context
                                    .read<CallCubit>()
                                    .setSpeakerEnabled(!state.isSpeakerEnabled),
                              ),
                              _CallControl(
                                label: l10n.videoCallEnd,
                                icon: Icons.call_end_rounded,
                                isDestructive: true,
                                onPressed: _confirmEnd,
                              ),
                            ],
                          )
                        else if (state.status == CallStatus.ended)
                          SizedBox(
                            width: double.infinity,
                            child: FilledButton(
                              onPressed: () => context.pop(),
                              child: Text(l10n.videoCallReturn),
                            ),
                          )
                        else
                          const SizedBox.shrink(),
                        const SizedBox(height: 16),
                      ],
                    ),
                  ),
                ),
        ),
      );
    },
  );

  String _failureMessage(
    AppLocalizations l10n,
    RealtimeCallFailureKind failure,
  ) => switch (failure) {
    RealtimeCallFailureKind.notAuthorized => l10n.videoCallAuthorizationFailure,
    RealtimeCallFailureKind.externalAiConsentRequired =>
      l10n.videoCallExternalAiConsentRequired,
    RealtimeCallFailureKind.featurePaused => l10n.videoCallFeaturePaused,
    RealtimeCallFailureKind.notConfigured ||
    RealtimeCallFailureKind.unavailable ||
    RealtimeCallFailureKind.safetyCheckUnavailable => l10n.videoCallUnavailable,
    RealtimeCallFailureKind.microphonePermissionDenied =>
      l10n.videoCallPermissionFailure,
    RealtimeCallFailureKind.microphonePermissionPermanentlyDenied =>
      l10n.videoCallPermissionPermanentlyDenied,
    RealtimeCallFailureKind.sessionExpired => l10n.videoCallSessionExpired,
    RealtimeCallFailureKind.audioUnavailable => l10n.videoCallAudioFailure,
    RealtimeCallFailureKind.stopUnconfirmed => l10n.videoCallStopUnconfirmed,
    RealtimeCallFailureKind.rateLimited => l10n.videoCallUsageLimit,
    RealtimeCallFailureKind.callCapacity => l10n.videoCallCapacityBusy,
    RealtimeCallFailureKind.monthlyCostLimit => l10n.videoCallMonthlyCostLimit,
    RealtimeCallFailureKind.connection ||
    RealtimeCallFailureKind.protocol => l10n.videoCallConnectionFailure,
  };

  String _formatDuration(int seconds) {
    final minutes = (seconds ~/ 60).toString().padLeft(2, '0');
    final remainingSeconds = (seconds % 60).toString().padLeft(2, '0');
    return '$minutes:$remainingSeconds';
  }
}

class _CallProgress extends StatelessWidget {
  const _CallProgress({required this.statusLabel});

  final String statusLabel;

  @override
  Widget build(BuildContext context) => SafeArea(
    child: Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              Icons.graphic_eq_rounded,
              size: 96,
              color: Theme.of(context).colorScheme.primary,
            ),
            const SizedBox(height: 16),
            Text(
              AppLocalizations.of(context).videoCallAssistant,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            const SizedBox(height: 8),
            Text(statusLabel, textAlign: TextAlign.center),
            const SizedBox(height: 24),
            const SizedBox.square(
              dimension: 36,
              child: CircularProgressIndicator(),
            ),
          ],
        ),
      ),
    ),
  );
}

class _TranscriptCard extends StatelessWidget {
  const _TranscriptCard({
    required this.role,
    required this.text,
    required this.translationUnavailable,
  });

  final String role;
  final String text;
  final bool translationUnavailable;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              role,
              style: TextStyle(
                color: colors.primary,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 8),
            Text(text, style: Theme.of(context).textTheme.titleMedium),
            if (translationUnavailable) ...[
              const SizedBox(height: 8),
              Text(
                AppLocalizations.of(context).videoCallTranslationUnavailable,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _CallControl extends StatelessWidget {
  const _CallControl({
    required this.label,
    required this.icon,
    required this.onPressed,
    this.isDestructive = false,
  });

  final String label;
  final IconData icon;
  final VoidCallback onPressed;
  final bool isDestructive;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        IconButton.filled(
          tooltip: label,
          onPressed: onPressed,
          style: IconButton.styleFrom(
            backgroundColor: isDestructive ? colors.error : colors.surface,
            foregroundColor: isDestructive ? colors.onError : colors.onSurface,
            minimumSize: Size.square(isDestructive ? 64 : 56),
          ),
          icon: Icon(icon),
        ),
        const SizedBox(height: 8),
        Text(label, style: Theme.of(context).textTheme.labelSmall),
      ],
    );
  }
}
