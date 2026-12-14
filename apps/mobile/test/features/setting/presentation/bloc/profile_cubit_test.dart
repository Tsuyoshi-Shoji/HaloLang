import 'package:bloc_test/bloc_test.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/setting/application/edit_profile_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';
import 'package:halolang/features/setting/domain/profile_photo_picker.dart';
import 'package:halolang/features/setting/presentation/bloc/profile_cubit.dart';
import 'package:mocktail/mocktail.dart';

class _Load extends Mock implements LoadProfileUseCase {}

class _Save extends Mock implements EditProfileUseCase {}

class _Picker extends Mock implements ProfilePhotoPicker {}

void main() {
  const profile = (
    displayName: '名前',
    learningLanguage: LearningLanguage.en,
    conversationMode: ConversationMode.daily,
    occupation: null,
    birthDate: null,
  );
  const loaded = ProfileState(
    status: OperationStatus.success,
    original: profile,
    draft: profile,
    originalPhoto: 'existing',
    draftPhoto: 'existing',
  );
  late _Load load;
  late _Save save;
  late _Picker picker;
  setUp(() {
    load = _Load();
    save = _Save();
    picker = _Picker();
    when(load.call).thenAnswer((_) async => const Success(profile));
    when(load.loadPhoto).thenAnswer((_) async => const Success('existing'));
  });

  blocTest<ProfileCubit, ProfileState>(
    '写真選択をキャンセルしたとき、既存画像を保持する',
    build: () {
      when(
        () => picker.pick(ProfilePhotoSource.library),
      ).thenAnswer((_) async => const Success(null));
      return ProfileCubit(load, save, picker);
    },
    act: (cubit) async {
      await cubit.load();
      await cubit.selectPhoto(ProfilePhotoSource.library);
    },
    expect: () => [
      const ProfileState(status: OperationStatus.loading),
      loaded,
      loaded.copyWith(isPickingPhoto: true),
      loaded,
    ],
    verify: (_) =>
        verify(() => picker.pick(ProfilePhotoSource.library)).called(1),
  );

  blocTest<ProfileCubit, ProfileState>(
    '復帰した写真があるとき、保存済み画像は変更せず編集内容に復元する',
    build: () {
      when(
        picker.takeRecovered,
      ).thenAnswer((_) async => const Success('recovered'));
      return ProfileCubit(load, save, picker);
    },
    act: (cubit) => cubit.load(recoverPhoto: true),
    expect: () => [
      const ProfileState(status: OperationStatus.loading),
      loaded,
      loaded.copyWith(isPickingPhoto: true),
      loaded.copyWith(draftPhoto: 'recovered'),
    ],
    verify: (_) => verify(picker.takeRecovered).called(1),
  );

  blocTest<ProfileCubit, ProfileState>(
    '写真の選択に失敗したとき、既存画像を保持しエラーを表示する',
    build: () {
      when(
        () => picker.pick(ProfilePhotoSource.camera),
      ).thenAnswer((_) async => const Failure(FailureKind.unavailable));
      return ProfileCubit(load, save, picker);
    },
    act: (cubit) async {
      await cubit.load();
      await cubit.selectPhoto(ProfilePhotoSource.camera);
    },
    expect: () => [
      const ProfileState(status: OperationStatus.loading),
      loaded,
      loaded.copyWith(isPickingPhoto: true),
      loaded.copyWith(photoFailure: FailureKind.unavailable),
    ],
    verify: (_) =>
        verify(() => picker.pick(ProfilePhotoSource.camera)).called(1),
  );
}
