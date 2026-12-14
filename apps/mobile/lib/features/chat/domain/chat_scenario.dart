import 'package:halolang/core/models/profile.dart';

/// 職業別シナリオ会話の場面指定。サーバーへは職業コードと場面 ID だけを送る。
class ChatScenario {
  const ChatScenario({required this.occupation, required this.sceneId});

  final Occupation occupation;
  final String sceneId;

  static final _sceneIdPattern = RegExp(r'^[a-z][a-z0-9_]{1,47}$');

  static ChatScenario? tryParse(Object? data) {
    if (data case {
      'occupation': final String code,
      'sceneId': final String sceneId,
    } when _sceneIdPattern.hasMatch(sceneId)) {
      final occupation = Occupation.values
          .where((item) => item.hasScenarios && item.code == code)
          .firstOrNull;
      if (occupation == null) return null;
      return ChatScenario(occupation: occupation, sceneId: sceneId);
    }
    return null;
  }

  Map<String, String> toJson() => {
    'occupation': occupation.code,
    'sceneId': sceneId,
  };

  @override
  bool operator ==(Object other) =>
      other is ChatScenario &&
      other.occupation == occupation &&
      other.sceneId == sceneId;

  @override
  int get hashCode => Object.hash(occupation, sceneId);
}
