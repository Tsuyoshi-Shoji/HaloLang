import 'package:flutter/material.dart';
import 'package:halolang/core/presentation/learning_preferences_presentation.dart';
import 'package:halolang/features/setting/domain/profile_photo_picker.dart';

Future<ProfilePhotoSource?> selectProfilePhoto(BuildContext context) =>
    showModalBottomSheet<ProfilePhotoSource>(
      context: context,
      builder: (context) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.camera_alt_outlined),
              title: Text(context.l10n.settingPhotoCamera),
              subtitle: Text(context.l10n.settingCameraExplanation),
              onTap: () => Navigator.pop(context, ProfilePhotoSource.camera),
            ),
            ListTile(
              leading: const Icon(Icons.photo_library_outlined),
              title: Text(context.l10n.settingPhotoLibrary),
              onTap: () => Navigator.pop(context, ProfilePhotoSource.library),
            ),
          ],
        ),
      ),
    );
