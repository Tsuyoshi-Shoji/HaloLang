import 'package:flutter/material.dart';
import 'package:halolang/app/mock/mock_navigation.dart';
import 'package:halolang/app/mock/mock_options.dart';
import 'package:halolang/core/presentation/widgets/app_components.dart';

typedef MockBackground = AppBackground;
typedef MockCard = AppCard;
typedef MockPrimaryButton = PrimaryActionButton;
typedef MockAvatar = AppAvatar;
typedef MockBrand = AppBrand;
typedef MockConversationArt = ConversationArt;
typedef MockSectionTitle = SectionTitle;

void showMockNotice(BuildContext context) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(context.l10n.mockNoAction)));
}

void closeMockScreen(BuildContext context) => closeAppScreen(context);

class MockScaffold extends StatelessWidget {
  const MockScaffold({
    required this.child,
    this.title,
    this.homeButton = false,
    this.backButton = true,
    this.navigationIndex,
    this.showNavigation = false,
    this.settingsPath = '/settings',
    this.floatingActionButton,
    this.footer,
    this.rose = false,
    this.vividBackground = false,
    this.headerIcon,
    super.key,
  });

  final Widget child;
  final String? title;
  final bool homeButton;
  final bool backButton;
  final int? navigationIndex;
  final bool showNavigation;
  final String settingsPath;
  final Widget? floatingActionButton;
  final Widget? footer;
  final bool rose;
  final bool vividBackground;
  final IconData? headerIcon;

  @override
  Widget build(BuildContext context) => AppScaffold(
    title: title,
    homeButton: homeButton,
    backButton: backButton,
    floatingActionButton: floatingActionButton,
    footer: footer,
    rose: rose,
    vividBackground: vividBackground,
    headerIcon: headerIcon,
    extendBody: showNavigation,
    bottomNavigationBar: showNavigation
        ? MockNavigation(
            selectedIndex: navigationIndex,
            settingsPath: settingsPath,
          )
        : null,
    child: child,
  );
}

class MockProfileAvatar extends StatelessWidget {
  const MockProfileAvatar({required this.onPressed, this.size = 64, super.key});

  final VoidCallback onPressed;
  final double size;

  @override
  Widget build(BuildContext context) => Center(
    widthFactor: 1,
    child: Stack(
      children: [
        Padding(
          padding: const EdgeInsets.only(right: 8, bottom: 8),
          child: MockAvatar(size: size, female: true),
        ),
        Positioned(
          right: 0,
          bottom: 0,
          child: IconButton.filled(
            tooltip: context.l10n.mockPhoto,
            onPressed: onPressed,
            icon: const Icon(Icons.camera_alt_outlined, size: 20),
          ),
        ),
      ],
    ),
  );
}

class MockModeSelector extends StatelessWidget {
  const MockModeSelector({
    required this.selected,
    required this.onSelected,
    this.includeAll = false,
    super.key,
  });

  final ConversationMode? selected;
  final ValueChanged<ConversationMode?> onSelected;
  final bool includeAll;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
    child: Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        if (includeAll)
          ChoiceChip(
            label: Text(context.l10n.mockAll),
            selected: selected == null,
            onSelected: (_) => onSelected(null),
          ),
        for (final mode in ConversationMode.values)
          ChoiceChip(
            avatar: Icon(mode.icon, size: 18),
            label: Text(mode.label(context.l10n)),
            selected: selected == mode,
            onSelected: (_) => onSelected(mode),
          ),
      ],
    ),
  );
}
