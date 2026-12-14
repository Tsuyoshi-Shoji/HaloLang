import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';

class HomeContent extends StatelessWidget {
  const HomeContent({
    required this.onStartChat,
    required this.onStartCall,
    this.bottomNavigationBar,
    this.extendBody = false,
    super.key,
  });

  final VoidCallback onStartChat;
  final VoidCallback? onStartCall;
  final Widget? bottomNavigationBar;
  final bool extendBody;

  @override
  Widget build(BuildContext context) => AppScaffold(
    title: context.l10n.mockHome,
    backButton: false,
    homeButton: true,
    showNavigation: true,
    showCallNavigation: onStartCall != null,
    vividBackground: true,
    bottomNavigationBar: bottomNavigationBar,
    extendBody: extendBody,
    child: ListView(
      padding: CompactLayout.isEnabled(context)
          ? const EdgeInsets.fromLTRB(20, 12, 20, 16)
          : const EdgeInsets.fromLTRB(20, 32, 20, 120),
      children: [
        Row(
          children: [
            Expanded(
              child: Text(
                context.l10n.mockWelcome,
                style: Theme.of(context).textTheme.headlineLarge?.copyWith(
                  fontWeight: FontWeight.w800,
                ),
              ),
            ),
            ConversationArt(
              width: CompactLayout.isEnabled(context) ? 104 : 136,
            ),
          ],
        ),
        Text(
          onStartCall == null
              ? context.l10n.mockChatDescription
              : context.l10n.mockHomeDescription,
          style: Theme.of(context).textTheme.bodyLarge?.copyWith(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
            height: 1.8,
            fontWeight: FontWeight.w600,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          context.l10n.mockHomeSettingsNote,
          style: Theme.of(context).textTheme.bodySmall?.copyWith(
            color: Theme.of(context).colorScheme.onSurfaceVariant,
          ),
        ),
        SizedBox(height: CompactLayout.isEnabled(context) ? 20 : 44),
        Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              child: _ConversationCard(
                title: context.l10n.mockStartChat,
                description: context.l10n.mockChatDescription,
                icon: Icons.chat_rounded,
                onTap: onStartChat,
              ),
            ),
            if (onStartCall case final startCall?) ...[
              const SizedBox(width: 14),
              Expanded(
                child: _ConversationCard(
                  title: context.l10n.mockStartCall,
                  description: context.l10n.mockCallDescription,
                  icon: Icons.call_outlined,
                  blue: true,
                  onTap: startCall,
                ),
              ),
            ],
          ],
        ),
      ],
    ),
  );
}

class _ConversationCard extends StatelessWidget {
  const _ConversationCard({
    required this.title,
    required this.description,
    required this.icon,
    required this.onTap,
    this.blue = false,
  });

  final String title;
  final String description;
  final IconData icon;
  final VoidCallback onTap;
  final bool blue;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final accent = blue ? colors.secondary : colors.primary;
    final compact = CompactLayout.isEnabled(context);
    return AppCard(
      tint: blue ? colors.secondaryContainer : colors.primaryContainer,
      onTap: onTap,
      padding: EdgeInsets.symmetric(
        horizontal: 14,
        vertical: compact ? 16 : 24,
      ),
      child: Column(
        children: [
          Icon(icon, size: compact ? 40 : 52, color: accent),
          SizedBox(height: compact ? 12 : 24),
          Text(
            title,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.titleMedium?.copyWith(
              color: colors.onSurface,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 12),
          Text(
            description,
            textAlign: TextAlign.center,
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(
              color: colors.onSurfaceVariant,
              height: 1.6,
            ),
          ),
          SizedBox(height: compact ? 12 : 24),
          CircleAvatar(
            backgroundColor: accent,
            foregroundColor: colors.onPrimary,
            child: const Icon(Icons.arrow_forward_rounded),
          ),
        ],
      ),
    );
  }
}
