import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/features/tutorial/presentation/widgets/tutorial_content.dart';

class MockTutorialScreen extends StatefulWidget {
  const MockTutorialScreen({this.readOnly = false, super.key});

  final bool readOnly;

  @override
  State<MockTutorialScreen> createState() => _MockTutorialScreenState();
}

class _MockTutorialScreenState extends State<MockTutorialScreen> {
  int _page = 0;

  @override
  Widget build(BuildContext context) => TutorialContent(
    page: _page,
    readOnly: widget.readOnly,
    onPageChanged: (page) => setState(() => _page = page),
    onCompleted: () => context.go('/terms'),
  );
}
