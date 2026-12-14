import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_components.dart';
import 'package:halolang/app/mock/mock_options.dart';

class MockCallingScreen extends StatefulWidget {
  const MockCallingScreen({
    this.language = LearningLanguage.en,
    this.mode = ConversationMode.daily,
    this.female = false,
    super.key,
  });

  final LearningLanguage language;
  final ConversationMode mode;
  final bool female;

  @override
  State<MockCallingScreen> createState() => _MockCallingScreenState();
}

class _MockCallingScreenState extends State<MockCallingScreen> {
  bool _muted = true;
  bool _speaker = true;
  bool _subtitles = true;
  bool _translation = true;
  bool _feedback = false;

  void _end() {
    if (_feedback) {
      // 通話画面を置換し、振り返りを閉じたときに終了済み通話へ戻さない。
      context.pushReplacement('/feedback');
    } else {
      closeMockScreen(context);
    }
  }

  Future<void> _confirmEnd() async {
    final end = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(context.l10n.mockEndCallQuestion),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: Text(context.l10n.mockContinue),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: Text(context.l10n.mockEndCall),
          ),
        ],
      ),
    );
    if (end == true && mounted) _end();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final colors = Theme.of(context).colorScheme;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop) _confirmEnd();
      },
      child: MockScaffold(
        rose: true,
        footer: Padding(
          padding: const EdgeInsets.fromLTRB(12, 8, 12, 12),
          child: Row(
            mainAxisAlignment: MainAxisAlignment.spaceEvenly,
            children: [
              _CallControl(
                label: _muted ? l10n.mockUnmute : l10n.mockMute,
                icon: _muted ? Icons.mic_off_outlined : Icons.mic_outlined,
                onPressed: () => setState(() => _muted = !_muted),
              ),
              _CallControl(
                label: l10n.mockEndCall,
                icon: Icons.call_end_rounded,
                danger: true,
                onPressed: _end,
              ),
              _CallControl(
                label: l10n.mockSpeaker,
                icon: _speaker
                    ? Icons.volume_up_outlined
                    : Icons.volume_off_outlined,
                onPressed: () => setState(() => _speaker = !_speaker),
              ),
            ],
          ),
        ),
        child: ListView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
          children: [
            Align(
              alignment: Alignment.centerLeft,
              child: IconButton(
                tooltip: l10n.mockBack,
                onPressed: _confirmEnd,
                icon: const Icon(Icons.arrow_back_rounded),
              ),
            ),
            const SizedBox(height: 4),
            Center(
              child: Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  border: Border.all(
                    color: colors.primary.withValues(alpha: .18),
                    width: 2,
                  ),
                ),
                child: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    border: Border.all(
                      color: colors.primary.withValues(alpha: .32),
                      width: 2,
                    ),
                  ),
                  child: MockAvatar(
                    size: 88,
                    female: widget.female,
                    language: widget.language,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              widget.female ? l10n.mockFemaleVoice : l10n.mockMaleVoice,
              textAlign: TextAlign.center,
              style: Theme.of(
                context,
              ).textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            Text(
              '${l10n.mockAI} · ${widget.language.label(l10n)} · ${widget.mode.label(l10n)}',
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 8),
            ExcludeSemantics(
              child: Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  for (final height in [8.0, 14.0, 22.0, 30.0, 22.0, 14.0, 8.0])
                    Container(
                      width: 4,
                      height: height,
                      margin: const EdgeInsets.symmetric(horizontal: 3),
                      decoration: BoxDecoration(
                        color: colors.primary,
                        borderRadius: BorderRadius.circular(4),
                      ),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            Text(
              l10n.mockCallTime,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall,
            ),
            Text(
              l10n.mockCallPreview,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 12),
            if (_subtitles)
              MockCard(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      l10n.mockAI,
                      style: TextStyle(
                        color: colors.primary,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      widget.language.samples.mockCallOriginal,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                    if (_translation &&
                        Localizations.localeOf(context).languageCode !=
                            widget.language.name) ...[
                      const Padding(
                        padding: EdgeInsets.symmetric(vertical: 8),
                        child: Divider(),
                      ),
                      Text(l10n.mockCallTranslation),
                    ],
                  ],
                ),
              ),
            const SizedBox(height: 8),
            Wrap(
              alignment: WrapAlignment.center,
              spacing: 8,
              children: [
                FilterChip(
                  label: Text(l10n.mockSubtitles),
                  selected: _subtitles,
                  onSelected: (value) => setState(() => _subtitles = value),
                ),
                FilterChip(
                  label: Text(l10n.mockTranslation),
                  selected: _translation,
                  onSelected: _subtitles
                      ? (value) => setState(() => _translation = value)
                      : null,
                ),
                FilterChip(
                  label: Text(l10n.mockFeedback),
                  selected: _feedback,
                  onSelected: (value) => setState(() => _feedback = value),
                ),
              ],
            ),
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
    this.danger = false,
  });

  final String label;
  final IconData icon;
  final VoidCallback onPressed;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Flexible(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton.filled(
            tooltip: label,
            onPressed: onPressed,
            style: IconButton.styleFrom(
              backgroundColor: danger ? colors.error : colors.surface,
              foregroundColor: danger ? colors.onError : colors.onSurface,
              minimumSize: Size.square(danger ? 64 : 52),
            ),
            icon: Icon(icon),
          ),
          const SizedBox(height: 8),
          Text(
            label,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.labelSmall,
          ),
        ],
      ),
    );
  }
}
