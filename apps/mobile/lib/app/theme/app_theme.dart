import 'package:flutter/material.dart';

abstract final class AppTheme {
  static final ThemeData light = ThemeData(
    useMaterial3: true,
    scaffoldBackgroundColor: const Color(0xFFFFFAF6),
    colorScheme: const ColorScheme.light(
      primary: Color(0xFFF47700),
      inversePrimary: Color(0xFFFFB128),
      onPrimary: Colors.white,
      primaryContainer: Color(0xFFFFE6CC),
      onPrimaryContainer: Color(0xFF814715),
      secondary: Color(0xFF369FF5),
      onSecondary: Colors.white,
      secondaryContainer: Color(0xFFDDF1FF),
      onSecondaryContainer: Color(0xFF2C617A),
      tertiary: Color(0xFFF0B7A7),
      tertiaryContainer: Color(0xFFFFE5DC),
      surface: Color(0xFFFFFDFC),
      surfaceContainerLow: Color(0xFFFFF5E8),
      surfaceContainerHighest: Color(0xFFF1EAE2),
      onSurface: Color(0xFF35271D),
      onSurfaceVariant: Color(0xFF777676),
      outline: Color(0xFFAA9C8E),
      outlineVariant: Color(0xFFEADFD3),
      error: Color(0xFFED4935),
    ),
    appBarTheme: const AppBarTheme(
      backgroundColor: Colors.transparent,
      surfaceTintColor: Colors.transparent,
      centerTitle: true,
      elevation: 0,
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: const Color(0xFFFFFDF9),
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: Color(0xFFEADFD3)),
      ),
      contentPadding: const EdgeInsets.all(16),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size(48, 52),
        shape: const StadiumBorder(),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size(48, 48),
        shape: const StadiumBorder(),
      ),
    ),
    chipTheme: const ChipThemeData(
      backgroundColor: Color(0xFFFFFDFC),
      selectedColor: Color(0xFFFFEEDB),
      shape: StadiumBorder(),
      side: BorderSide(color: Color(0xFFEADFD3)),
      padding: EdgeInsets.symmetric(horizontal: 10, vertical: 8),
    ),
    floatingActionButtonTheme: const FloatingActionButtonThemeData(
      backgroundColor: Color(0xFFF47700),
      foregroundColor: Colors.white,
      shape: CircleBorder(),
    ),
    badgeTheme: const BadgeThemeData(
      backgroundColor: Color(0xFFF47700),
      textColor: Colors.white,
    ),
    dividerTheme: const DividerThemeData(
      color: Color(0xFFEADFD3),
      space: 1,
      thickness: 1,
    ),
  );
}
