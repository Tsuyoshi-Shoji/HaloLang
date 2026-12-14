import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';

class ProfileAvatar extends StatelessWidget {
  const ProfileAvatar({
    required this.photo,
    required this.onPressed,
    this.size = 64,
    super.key,
  });

  final String? photo;
  final VoidCallback? onPressed;
  final double size;

  @override
  Widget build(BuildContext context) => Center(
    widthFactor: 1,
    child: Stack(
      children: [
        Padding(
          padding: const EdgeInsets.only(right: 8, bottom: 8),
          child: CircleAvatar(
            radius: size / 2,
            backgroundImage: photo == null
                ? null
                : MemoryImage(base64Decode(photo ?? '')),
            child: photo == null
                ? Icon(Icons.person_outline, size: size * .55)
                : null,
          ),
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
