import 'package:halolang/core/models/learning_preferences.dart';

enum Occupation {
  officeWorker('office_worker'),
  sales('sales'),
  softwareEngineer('software_engineer'),
  hospitality('hospitality'),
  retail('retail'),
  foodService('food_service'),
  nurseCaregiver('nurse_caregiver'),
  studentJobSeeker('student_job_seeker'),
  manager('manager'),
  marketing('marketing'),
  customerSupport('customer_support'),
  designer('designer'),
  teacher('teacher'),
  logistics('logistics'),
  tourismGuide('tourism_guide'),
  researcher('researcher'),
  governmentPublicService('government_public_service'),
  none('none'),
  student('student'),
  employee('employee'),
  selfEmployed('selfEmployed'),
  homemaker('homemaker'),
  other('other');

  const Occupation(this.code);

  final String code;

  static const selectable = [
    officeWorker,
    sales,
    softwareEngineer,
    hospitality,
    retail,
    foodService,
    nurseCaregiver,
    studentJobSeeker,
    manager,
    marketing,
    customerSupport,
    designer,
    teacher,
    logistics,
    tourismGuide,
    researcher,
    governmentPublicService,
    none,
  ];

  /// 職業別シナリオの対象か。未設定と旧職業値は対象外。
  bool get hasScenarios => this != none && selectable.contains(this);
}

typedef Profile = ({
  String displayName,
  LearningLanguage learningLanguage,
  ConversationMode conversationMode,
  Occupation? occupation,
  DateTime? birthDate,
});

bool isValidStoredBirthDate(DateTime? date) {
  if (date == null) return true;
  return date.year >= 1900 &&
      date.hour == 0 &&
      date.minute == 0 &&
      date.second == 0 &&
      date.millisecond == 0 &&
      date.microsecond == 0 &&
      !date.isUtc;
}

bool isValidBirthDate(DateTime? date) {
  if (!isValidStoredBirthDate(date)) return false;
  final today = DateTime.now();
  return date == null ||
      !date.isAfter(DateTime(today.year, today.month, today.day));
}

bool isValidDisplayName(String value) {
  final length = value.trim().runes.length;
  return length >= 1 &&
      length <= 32 &&
      !value.runes.any(
        (rune) =>
            rune <= 0x1f ||
            (rune >= 0x7f && rune <= 0x9f) ||
            rune == 0x2028 ||
            rune == 0x2029,
      );
}
