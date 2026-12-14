enum ChatMessageRole { user, assistant }

enum ChatMessageStatus { sending, streaming, sent, failed, interrupted }

class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.role,
    required this.text,
    required this.createdAt,
    required this.status,
    this.replyToMessageId,
    this.generationRequestId,
  });

  final String id;
  final ChatMessageRole role;
  final String text;
  final DateTime createdAt;
  final ChatMessageStatus status;
  final String? replyToMessageId;
  final String? generationRequestId;

  ChatMessage copyWith({
    String? text,
    ChatMessageStatus? status,
    String? generationRequestId,
  }) => ChatMessage(
    id: id,
    role: role,
    text: text ?? this.text,
    createdAt: createdAt,
    status: status ?? this.status,
    replyToMessageId: replyToMessageId,
    generationRequestId: generationRequestId ?? this.generationRequestId,
  );
}
