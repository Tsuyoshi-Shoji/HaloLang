import 'package:flutter/widgets.dart';

/// 文字や操作領域は縮めず、余白と装飾を抑えるレイアウトを部分的に有効にする。
class CompactLayout extends InheritedWidget {
  const CompactLayout({required super.child, super.key});

  static bool isEnabled(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<CompactLayout>() != null;

  @override
  bool updateShouldNotify(CompactLayout oldWidget) => false;
}
