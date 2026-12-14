enum ContactCategory {
  bug('bug', 'bug'),
  subscription('subscription', 'purchase'),
  accountDeletion('account_deletion', 'account'),
  aiResponse('ai_response', 'ai'),
  other('other', 'other');

  const ContactCategory(this.code, this.label);

  final String code;
  final String label;
}

typedef ContactSubmission = ({
  ContactCategory category,
  String message,
  String? replyTo,
});

enum ContactFailure implements Exception { invalid, rateLimited, unavailable }

abstract interface class ContactGateway {
  Future<void> submit(String idempotencyKey, ContactSubmission submission);
}
