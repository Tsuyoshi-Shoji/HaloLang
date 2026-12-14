import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_scaffold.dart';
import 'package:halolang/features/setting/presentation/bloc/call_preferences_cubit.dart';

class CallSettings extends StatelessWidget {
  const CallSettings({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SectionTitle(l10n.mockCallSettings),
        Text(l10n.settingCallFeaturesUnavailable),
        AppCard(
          padding: EdgeInsets.zero,
          child: BlocBuilder<CallPreferencesCubit, CallPreferencesState>(
            builder: (context, state) {
              if (state is CallPreferencesLoading) {
                return const Center(child: CircularProgressIndicator());
              }
              if (state is CallPreferencesFailure) {
                return Column(
                  children: [
                    InlineError(l10n.startupLoadError),
                    TextButton(
                      onPressed: context.read<CallPreferencesCubit>().load,
                      child: Text(l10n.startupRetry),
                    ),
                  ],
                );
              }
              final ready = state as CallPreferencesReady;
              final preferences = ready.preferences;
              final cubit = context.read<CallPreferencesCubit>();
              return Column(
                children: [
                  SwitchListTile(
                    title: Text(l10n.mockSubtitles),
                    value: preferences.subtitles,
                    onChanged: ready.saving
                        ? null
                        : (value) => cubit.save((
                            subtitles: value,
                            translation: preferences.translation,
                            feedback: preferences.feedback,
                          )),
                  ),
                  SwitchListTile(
                    title: Text(l10n.mockTranslation),
                    value: preferences.translation,
                    onChanged: ready.saving
                        ? null
                        : (value) => cubit.save((
                            subtitles: preferences.subtitles,
                            translation: value,
                            feedback: preferences.feedback,
                          )),
                  ),
                  SwitchListTile(
                    title: Text(l10n.mockCallFeedback),
                    value: preferences.feedback,
                    onChanged: ready.saving
                        ? null
                        : (value) async {
                            if (value) {
                              final confirmed = await showDialog<bool>(
                                context: context,
                                builder: (dialogContext) => AlertDialog(
                                  title: Text(l10n.mockCallFeedback),
                                  content: Text(
                                    l10n.settingFeedbackExplanation,
                                  ),
                                  actions: [
                                    TextButton(
                                      onPressed: () =>
                                          Navigator.pop(dialogContext, false),
                                      child: Text(l10n.startupClose),
                                    ),
                                    TextButton(
                                      onPressed: () =>
                                          Navigator.pop(dialogContext, true),
                                      child: Text(l10n.settingFeedbackEnable),
                                    ),
                                  ],
                                ),
                              );
                              if (confirmed != true || !context.mounted) return;
                            }
                            final latest = cubit.state;
                            if (latest is! CallPreferencesReady ||
                                latest.saving) {
                              return;
                            }
                            await cubit.save((
                              subtitles: latest.preferences.subtitles,
                              translation: latest.preferences.translation,
                              feedback: value,
                            ));
                          },
                  ),
                  if (ready.failed) InlineError(l10n.startupSaveError),
                ],
              );
            },
          ),
        ),
      ],
    );
  }
}
