import 'package:flutter/material.dart';

class SplashScreen extends StatelessWidget {
  const SplashScreen({super.key});

  @override
  Widget build(BuildContext context) => const Scaffold(
    body: SizedBox.expand(
      child: Image(
        image: AssetImage('assets/images/mock/splash.png'),
        fit: BoxFit.cover,
        excludeFromSemantics: true,
      ),
    ),
  );
}
