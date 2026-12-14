import 'package:halolang/core/errors/result.dart';

typedef CallPreferences = ({bool subtitles, bool translation, bool feedback});

const defaultCallPreferences = (
  subtitles: true,
  translation: true,
  feedback: false,
);

abstract interface class CallPreferencesRepository {
  Future<Result<CallPreferences>> load();
  Future<Result<void>> save(CallPreferences preferences);
}
