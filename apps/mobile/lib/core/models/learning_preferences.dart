enum LearningLanguage { ja, en, zh, ko }

enum ConversationMode { daily, business }

enum SessionStyle { chat, videoCall }

enum Plan { free, standard, premium }

bool hasPaidSubscription(Plan? plan) => switch (plan) {
  Plan.standard || Plan.premium => true,
  Plan.free || null => false,
};

bool hasPremiumSubscription(Plan? plan) => plan == Plan.premium;

bool canSelectPreferences(
  Plan? confirmedPlan,
  LearningLanguage language,
  ConversationMode mode,
) {
  final languageAvailable =
      language == LearningLanguage.ja ||
      language == LearningLanguage.en ||
      hasPaidSubscription(confirmedPlan);
  return languageAvailable &&
      (mode == ConversationMode.daily || hasPaidSubscription(confirmedPlan));
}
