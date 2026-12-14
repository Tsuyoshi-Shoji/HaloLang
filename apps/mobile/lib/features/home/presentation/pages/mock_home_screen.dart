import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/app/mock/mock_navigation.dart';
import 'package:halolang/features/home/presentation/widgets/home_content.dart';

class MockHomeScreen extends StatelessWidget {
  const MockHomeScreen({super.key});

  @override
  Widget build(BuildContext context) => HomeContent(
    onStartChat: () => context.push('/chat'),
    onStartCall: () => context.push('/calling'),
    bottomNavigationBar: const MockNavigation(),
    extendBody: true,
  );
}
