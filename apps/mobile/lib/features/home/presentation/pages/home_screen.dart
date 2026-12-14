import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';
import 'package:halolang/features/home/presentation/widgets/home_content.dart';

class HomeScreen extends StatelessWidget {
  const HomeScreen({this.showCalls = false, super.key});

  final bool showCalls;

  @override
  Widget build(BuildContext context) => HomeContent(
    onStartChat: () => context.push('/chats/new'),
    onStartCall: showCalls ? () => context.push('/calls/random') : null,
    extendBody: true,
  );
}
