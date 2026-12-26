import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/core/presentation/widgets/compact_layout.dart';

void closeAppScreen(BuildContext context) {
  if (context.canPop()) {
    context.pop();
  } else {
    context.go('/home');
  }
}

class AppBackground extends StatelessWidget {
  const AppBackground({
    required this.child,
    this.rose = false,
    this.vivid = false,
    super.key,
  });

  final Widget child;
  final bool rose;
  final bool vivid;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Stack(
      children: [
        Positioned.fill(
          child: DecoratedBox(
            decoration: BoxDecoration(
              gradient: LinearGradient(
                begin: Alignment.topCenter,
                end: Alignment.bottomCenter,
                colors: [
                  rose
                      ? colors.tertiaryContainer.withValues(alpha: .6)
                      : colors.surface,
                  Theme.of(context).scaffoldBackgroundColor,
                ],
              ),
            ),
          ),
        ),
        Positioned.fill(
          child: ExcludeSemantics(
            child: CustomPaint(
              painter: _WavePainter(
                pale: rose ? colors.tertiaryContainer : colors.primaryContainer,
                accent: vivid ? colors.inversePrimary : colors.primaryContainer,
                end: vivid ? colors.primary : colors.tertiaryContainer,
              ),
            ),
          ),
        ),
        child,
      ],
    );
  }
}

class _WavePainter extends CustomPainter {
  const _WavePainter({
    required this.pale,
    required this.accent,
    required this.end,
  });

  final Color pale;
  final Color accent;
  final Color end;

  @override
  void paint(Canvas canvas, Size size) {
    final w = size.width;
    final h = size.height;
    final top = Path()
      ..moveTo(0, h * .09)
      ..cubicTo(w * .3, h * -.01, w * .42, h * .25, w, h * .08)
      ..lineTo(w, h * .23)
      ..cubicTo(w * .55, h * .08, w * .35, h * .35, 0, h * .24)
      ..close();
    canvas.drawPath(
      top,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topCenter,
          end: Alignment.bottomCenter,
          colors: [pale.withValues(alpha: .6), pale.withValues(alpha: 0)],
        ).createShader(Rect.fromLTWH(0, 0, w, h * .35)),
    );
    final bottom = Path()
      ..moveTo(0, h * .9)
      ..cubicTo(w * .3, h * .63, w * .38, h, w * .7, h * .79)
      ..quadraticBezierTo(w * .86, h * .66, w, h * .73)
      ..lineTo(w, h)
      ..lineTo(0, h)
      ..close();
    canvas.drawPath(
      bottom,
      Paint()
        ..shader = LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [accent.withValues(alpha: .65), end.withValues(alpha: .2)],
        ).createShader(Rect.fromLTWH(0, h * .7, w, h * .3)),
    );
  }

  @override
  bool shouldRepaint(_WavePainter oldDelegate) =>
      pale != oldDelegate.pale ||
      accent != oldDelegate.accent ||
      end != oldDelegate.end;
}

class AppScaffold extends StatelessWidget {
  const AppScaffold({
    required this.child,
    this.title,
    this.homeButton = false,
    this.backButton = false,
    this.onBack,
    this.navigationIndex,
    this.showNavigation = false,
    this.showCallNavigation = true,
    this.settingsPath = '/setting',
    this.floatingActionButton,
    this.footer,
    this.rose = false,
    this.vividBackground = false,
    this.headerIcon,
    this.trailing,
    this.bottomNavigationBar,
    this.extendBody = false,
    super.key,
  });

  final Widget child;
  final String? title;
  final bool homeButton;
  final bool backButton;
  final VoidCallback? onBack;
  final int? navigationIndex;
  final bool showNavigation;
  final bool showCallNavigation;
  final String settingsPath;
  final Widget? floatingActionButton;
  final Widget? footer;
  final bool rose;
  final bool vividBackground;
  final IconData? headerIcon;

  /// ヘッダー右端に置く操作。指定時はホームボタンの代わりに表示する。
  final Widget? trailing;
  final Widget? bottomNavigationBar;
  final bool extendBody;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      extendBody: extendBody,
      body: AppBackground(
        rose: rose,
        vivid: vividBackground,
        child: SafeArea(
          child: Column(
            children: [
              if (title != null)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: Row(
                    children: [
                      if (backButton)
                        IconButton(
                          tooltip: context.l10n.mockBack,
                          onPressed: onBack ?? () => closeAppScreen(context),
                          icon: const Icon(Icons.arrow_back_rounded),
                        )
                      else
                        const SizedBox(width: 48),
                      Expanded(
                        child: Padding(
                          padding: EdgeInsets.symmetric(
                            vertical: CompactLayout.isEnabled(context)
                                ? 10
                                : 18,
                          ),
                          child: Column(
                            children: [
                              if (headerIcon != null) ...[
                                Icon(
                                  headerIcon,
                                  color: Theme.of(context).colorScheme.primary,
                                  size: 28,
                                ),
                                const SizedBox(height: 6),
                              ],
                              Text(
                                title ?? '',
                                textAlign: TextAlign.center,
                                style: Theme.of(context).textTheme.titleLarge
                                    ?.copyWith(fontWeight: FontWeight.w700),
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (trailing case final trailing?)
                        trailing
                      else if (homeButton)
                        IconButton(
                          tooltip: context.l10n.mockHome,
                          onPressed: () => context.go('/home'),
                          icon: const Icon(Icons.home_outlined),
                        )
                      else
                        const SizedBox(width: 48),
                    ],
                  ),
                ),
              Expanded(child: child),
              if (footer != null) footer ?? const SizedBox.shrink(),
            ],
          ),
        ),
      ),
      floatingActionButton: floatingActionButton,
      bottomNavigationBar:
          bottomNavigationBar ??
          (showNavigation
              ? AppNavigation(
                  selectedIndex: navigationIndex,
                  showCalls: showCallNavigation,
                  settingsPath: settingsPath,
                )
              : null),
    );
  }
}

class AppNavigation extends StatelessWidget {
  const AppNavigation({
    this.selectedIndex,
    this.selectedPath,
    this.settingsPath = '/setting',
    this.showCalls = true,
    super.key,
  });

  final int? selectedIndex;
  final String? selectedPath;
  final String settingsPath;
  final bool showCalls;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final highContrast = MediaQuery.highContrastOf(context);
    final items = [
      (
        Icons.chat_bubble_outline_rounded,
        Icons.chat_bubble_rounded,
        context.l10n.mockChat,
        '/chats',
      ),
      (
        Icons.call_outlined,
        Icons.call_rounded,
        context.l10n.mockCalls,
        '/calls',
      ),
      (
        Icons.calendar_month_outlined,
        Icons.calendar_month_rounded,
        context.l10n.calendarNavigationLabel,
        '/calendar',
      ),
      (
        Icons.settings_outlined,
        Icons.settings_rounded,
        context.l10n.mockSettings,
        settingsPath,
      ),
    ];
    final selected =
        selectedIndex ??
        (selectedPath == null
            ? null
            : items.indexWhere((item) => item.$4 == selectedPath));
    const radius = BorderRadius.all(Radius.circular(40));
    return SafeArea(
      top: false,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
        child: DecoratedBox(
          decoration: BoxDecoration(
            borderRadius: radius,
            boxShadow: [
              BoxShadow(
                color: colors.shadow.withValues(alpha: .1),
                blurRadius: 24,
                offset: const Offset(0, 8),
              ),
            ],
          ),
          child: ClipRRect(
            borderRadius: radius,
            child: BackdropFilter(
              enabled: !highContrast,
              filter: ui.ImageFilter.blur(sigmaX: 20, sigmaY: 20),
              child: DecoratedBox(
                decoration: BoxDecoration(
                  borderRadius: radius,
                  color: highContrast ? colors.surface : null,
                  gradient: highContrast
                      ? null
                      : LinearGradient(
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                          colors: [
                            colors.surface.withValues(alpha: .82),
                            colors.surface.withValues(alpha: .46),
                            colors.surface.withValues(alpha: .68),
                          ],
                          stops: const [0, .6, 1],
                        ),
                  border: Border.all(
                    color: highContrast
                        ? colors.outline
                        : colors.surface.withValues(alpha: .9),
                  ),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(4),
                  child: Row(
                    children: [
                      for (var i = 0; i < items.length; i++)
                        if (showCalls || i != 1)
                          Expanded(
                            child: _AppNavigationItem(
                              icon: items[i].$1,
                              selectedIcon: items[i].$2,
                              label: items[i].$3,
                              selected: selected == i,
                              onTap: () => context.go(items[i].$4),
                            ),
                          ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _AppNavigationItem extends StatelessWidget {
  const _AppNavigationItem({
    required this.icon,
    required this.selectedIcon,
    required this.label,
    required this.selected,
    required this.onTap,
  });

  final IconData icon;
  final IconData selectedIcon;
  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final highContrast = MediaQuery.highContrastOf(context);
    const radius = BorderRadius.all(Radius.circular(32));
    return Semantics(
      selected: selected,
      button: true,
      child: AnimatedContainer(
        duration: MediaQuery.disableAnimationsOf(context)
            ? Duration.zero
            : const Duration(milliseconds: 180),
        curve: Curves.easeOutCubic,
        decoration: BoxDecoration(
          borderRadius: radius,
          color: selected
              ? colors.primaryContainer.withValues(
                  alpha: highContrast ? 1 : .75,
                )
              : colors.surface.withValues(alpha: 0),
          border: Border.all(
            color: selected
                ? highContrast
                      ? colors.primary
                      : colors.surface.withValues(alpha: .85)
                : colors.surface.withValues(alpha: 0),
          ),
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            borderRadius: radius,
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 56),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 8),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      selected ? selectedIcon : icon,
                      size: 24,
                      color: selected
                          ? colors.primary
                          : colors.onSurfaceVariant,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      label,
                      textAlign: TextAlign.center,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      softWrap: false,
                      style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: selected
                            ? colors.onPrimaryContainer
                            : colors.onSurfaceVariant,
                        fontWeight: selected
                            ? FontWeight.w700
                            : FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class AppCard extends StatelessWidget {
  const AppCard({
    required this.child,
    this.highlighted = false,
    this.padding = const EdgeInsets.all(20),
    this.onTap,
    this.tint,
    super.key,
  });

  final Widget child;
  final bool highlighted;
  final EdgeInsets padding;
  final VoidCallback? onTap;
  final Color? tint;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    final radius = BorderRadius.circular(24);
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: radius,
        boxShadow: [
          BoxShadow(
            color: colors.primary.withValues(alpha: .06),
            blurRadius: 24,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: Material(
        color: colors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: radius,
          side: BorderSide(
            color: highlighted ? colors.primary : colors.surface,
          ),
        ),
        clipBehavior: Clip.antiAlias,
        child: Ink(
          decoration: BoxDecoration(
            gradient: LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [
                tint ??
                    (highlighted
                        ? colors.primaryContainer.withValues(alpha: .65)
                        : colors.surface),
                colors.surface,
              ],
            ),
          ),
          child: InkWell(
            onTap: onTap,
            child: Padding(padding: padding, child: child),
          ),
        ),
      ),
    );
  }
}

class PrimaryActionButton extends StatelessWidget {
  const PrimaryActionButton({
    required this.label,
    required this.onPressed,
    this.isSaving = false,
    super.key,
  });

  final String label;
  final VoidCallback? onPressed;
  final bool isSaving;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return DecoratedBox(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(40),
        gradient: onPressed == null || isSaving
            ? null
            : LinearGradient(colors: [colors.inversePrimary, colors.primary]),
      ),
      child: SizedBox(
        width: double.infinity,
        child: FilledButton(
          style: FilledButton.styleFrom(
            backgroundColor: Colors.transparent,
            shadowColor: Colors.transparent,
            padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 16),
          ),
          onPressed: isSaving ? null : onPressed,
          child: Text(
            isSaving ? context.l10n.startupSaving : label,
            textAlign: TextAlign.center,
          ),
        ),
      ),
    );
  }
}

class AppAvatar extends StatelessWidget {
  const AppAvatar({
    this.size = 56,
    this.female = false,
    this.language,
    super.key,
  });

  final double size;
  final bool female;
  final LearningLanguage? language;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return SizedBox(
      width: size + 8,
      height: size + 8,
      child: Stack(
        children: [
          Container(
            width: size,
            height: size,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: colors.primaryContainer,
              border: Border.all(color: colors.surface, width: 3),
            ),
            clipBehavior: Clip.antiAlias,
            child: Image.asset(
              (language ?? LearningLanguage.en).avatarAsset(female: female),
              fit: BoxFit.cover,
              excludeFromSemantics: true,
            ),
          ),
          if (language != null)
            Positioned(
              right: 0,
              bottom: 0,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  color: colors.surface,
                  shape: BoxShape.circle,
                ),
                child: Padding(
                  padding: const EdgeInsets.all(2),
                  child: Text(
                    language?.flag ?? '',
                    style: TextStyle(fontSize: size * .28),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

class AppBrand extends StatelessWidget {
  const AppBrand({this.large = false, super.key});

  final bool large;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(large ? 36 : 22),
          child: Image.asset(
            'assets/images/mock/conversation_bubbles.png',
            width: large ? 120 : 72,
            height: large ? 120 : 72,
            excludeFromSemantics: true,
          ),
        ),
        const SizedBox(height: 8),
        Text(
          context.l10n.appTitle,
          style: Theme.of(context).textTheme.headlineLarge?.copyWith(
            color: colors.onSurface,
            fontWeight: FontWeight.w800,
            letterSpacing: 1,
          ),
        ),
      ],
    );
  }
}

class ConversationArt extends StatelessWidget {
  const ConversationArt({this.width = 160, super.key});

  final double width;

  @override
  Widget build(BuildContext context) => Image.asset(
    'assets/images/mock/conversation_bubbles.png',
    width: width,
    excludeFromSemantics: true,
  );
}

class SectionTitle extends StatelessWidget {
  const SectionTitle(this.title, {super.key});
  final String title;

  @override
  Widget build(BuildContext context) => Padding(
    padding: CompactLayout.isEnabled(context)
        ? const EdgeInsets.only(top: 12, bottom: 8)
        : const EdgeInsets.only(top: 24, bottom: 12),
    child: Text(
      title,
      style: Theme.of(
        context,
      ).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
    ),
  );
}
