import 'package:flutter/material.dart';
import 'package:halolang/features/tutorial/presentation/widgets/tutorial_content.dart';

class TutorialReadOnlyScreen extends StatefulWidget {
  const TutorialReadOnlyScreen({super.key});

  @override
  State<TutorialReadOnlyScreen> createState() => _TutorialReadOnlyScreenState();
}

class _TutorialReadOnlyScreenState extends State<TutorialReadOnlyScreen> {
  int _page = 0;

  @override
  Widget build(BuildContext context) => TutorialContent(
    page: _page,
    readOnly: true,
    onPageChanged: (page) => setState(() => _page = page),
  );
}
