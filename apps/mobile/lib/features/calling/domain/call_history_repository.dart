import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

class CallHistoryMessage {
  const CallHistoryMessage({
    required this.id,
    required this.role,
    required this.text,
    required this.createdAt,
  });

  final String id;
  final RealtimeCallRole role;
  final String text;
  final DateTime createdAt;
}

class CallHistory {
  const CallHistory({
    required this.id,
    required this.language,
    required this.mode,
    required this.voice,
    required this.createdAt,
    required this.messages,
  });

  final String id;
  final LearningLanguage language;
  final ConversationMode mode;
  final CallVoiceType voice;
  final DateTime createdAt;
  final List<CallHistoryMessage> messages;
}

abstract interface class CallHistoryRepository {
  Future<void> save(CallHistory history);
}
