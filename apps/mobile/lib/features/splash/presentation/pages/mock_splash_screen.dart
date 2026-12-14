import 'package:flutter/material.dart';

class MockSplashScreen extends StatelessWidget {
  const MockSplashScreen({super.key});

  @override
  Widget build(BuildContext context) => Scaffold(
    body: SizedBox.expand(
      child: Image.asset(
        'assets/images/mock/splash.png',
        fit: BoxFit.cover,
        excludeFromSemantics: true,
      ),
    ),
  );
}
