// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Korean (`ko`).
class AppLocalizationsKo extends AppLocalizations {
  AppLocalizationsKo([String locale = 'ko']) : super(locale);

  @override
  String get supportEmailInstructions =>
      '문의나 개인정보 요청 방법에 대한 상담은 아래 이메일로 일본어로 보내 주세요. 대화 내용, 음성, 구매 증빙, 요청 코드, 기기 ID, 비밀번호, 인증 정보는 보내지 마세요. 이메일 발송만으로는 본인 확인이나 삭제가 완료되지 않습니다.';

  @override
  String get privacyRequestTitle => '문의 및 개인정보 요청';

  @override
  String get privacyRequestInstructions =>
      '외부 양식으로 문의해 주세요. 양식, 안내 및 답변은 일본어로만 제공됩니다. 개인정보 요청은 코드 없이도 접수할 수 있습니다. 이 기기의 서버 기록을 확인하려면 코드를 발급하고 양식을 제출한 뒤 이 기기에서 확인하세요.';

  @override
  String get privacyRequestOpenForm => '문의 양식 열기';

  @override
  String get privacyRequestIssueCode => '요청 코드 발급';

  @override
  String get privacyRequestCodeInstructions =>
      '코드는 지금만 표시됩니다. 양식에 입력한 뒤 이 기기에서 접수 번호와 코드를 확인하세요.';

  @override
  String get privacyRequestCaseNumber => '접수 번호';

  @override
  String get privacyRequestCode => '요청 코드';

  @override
  String get privacyRequestConfirm => '이 기기에서 확인';

  @override
  String get privacyRequestConfirmed => '기기 확인이 완료되었습니다. 요청 처리는 아직 완료되지 않았습니다.';

  @override
  String get privacyRequestInvalid => '접수 번호와 요청 코드를 확인하세요.';

  @override
  String get privacyRequestAuthentication => '기기를 확인할 수 없습니다. 나중에 다시 시도하세요.';

  @override
  String get privacyRequestRateLimited => '코드 발급 한도에 도달했습니다. 나중에 다시 시도하세요.';

  @override
  String get privacyRequestConflict => '요청이 충돌했습니다. 입력 내용을 확인하세요.';

  @override
  String get privacyRequestUnavailable => '이용할 수 없습니다. 나중에 다시 시도하세요.';

  @override
  String get occupationOfficeWorker => '회사원 (일반·영업 사무)';

  @override
  String get occupationSales => '영업';

  @override
  String get occupationSoftwareEngineer => 'IT 엔지니어';

  @override
  String get occupationHospitality => '호텔·접객업';

  @override
  String get occupationRetail => '판매직';

  @override
  String get occupationFoodService => '음식점 직원';

  @override
  String get occupationNurseCaregiver => '간호·돌봄';

  @override
  String get occupationStudentJobSeeker => '학생·취업 준비';

  @override
  String get occupationManager => '관리직';

  @override
  String get occupationMarketing => '마케팅·홍보';

  @override
  String get occupationCustomerSupport => '고객 지원';

  @override
  String get occupationDesigner => '디자이너';

  @override
  String get occupationTeacher => '교사·강사';

  @override
  String get occupationLogistics => '물류·무역';

  @override
  String get occupationTourismGuide => '관광 가이드·여행업';

  @override
  String get occupationResearcher => '연구직';

  @override
  String get occupationGovernmentPublicService => '관공서·공무원 (외교관·해외 근무 포함)';

  @override
  String get occupationNone => '해당 없음';

  @override
  String get legalReleaseUnavailable =>
      '이용약관과 개인정보 처리방침이 아직 승인되지 않아 이 버전의 HaloLang은 사용할 수 없습니다.';

  @override
  String get callListVoiceExamples => '목소리 유형 예시 (제공 여부 미확인)';

  @override
  String get callListProfileError => '프로필을 불러오지 못했습니다. 설정을 확인하거나 다시 시도해 주세요.';

  @override
  String get callListEntitlementError =>
      '이용 권한을 확인하지 못해 통화를 시작할 수 없습니다. 다시 시도해 주세요.';

  @override
  String get callListPremiumRequired => '비즈니스 대화는 스탠다드와 프리미엄 플랜에 포함됩니다.';

  @override
  String get callListFreeRestriction => '통화는 프리미엄 플랜에서만 이용할 수 있습니다.';

  @override
  String get callListAvailabilityUnavailable =>
      '음성 제공 여부를 확인할 수 없어 아직 통화를 시작할 수 없습니다.';

  @override
  String get callListOpenSettings => '프로필 설정 확인';

  @override
  String get settingPreviewNotice => '화면 미리보기입니다. 전송과 삭제는 아직 사용할 수 없습니다.';

  @override
  String get settingNotSet => '미설정';

  @override
  String get settingPersonalDetailsNotice =>
      '직업은 선택 사항이며 이 기기에 저장됩니다. 직업별 시나리오를 사용할 때만 직업 종류를 서버로 전송합니다.';

  @override
  String get settingCallFeaturesUnavailable =>
      '통화 자막·번역과 통화 후 피드백 설정을 변경할 수 있습니다.';

  @override
  String get settingFeedbackExplanation =>
      '켜면 자막 설정과 관계없이 확정된 본인 발화 텍스트를 통화 중 기기 메모리에 일시 보관합니다. 통화 후 OpenAI로 보내 피드백을 생성하고 결과만 기기에 저장합니다. 분석용 발화 텍스트는 저장하지 않습니다. 끄면 분석용 임시 입력을 삭제합니다. 결과는 기록에서 삭제할 수 있습니다.';

  @override
  String get settingFeedbackEnable => '설정 켜기';

  @override
  String get settingDeleteHistoryDetail =>
      '기기의 모든 대화, 메시지 및 피드백을 삭제합니다. 프로필과 구매 상태는 유지됩니다.';

  @override
  String get settingDeleteSessionHistoryDetail =>
      '앱이 실행되는 동안 보관된 모든 채팅과 메시지를 삭제합니다. 프로필, 설정 및 구매 상태는 변경되지 않습니다.';

  @override
  String get settingDeleteHistoryConfirm => '삭제';

  @override
  String get settingSessionHistoryDeleted => '이번 앱 실행 중의 모든 채팅 기록을 삭제했습니다.';

  @override
  String get settingResetProfileDetail =>
      '이름, 이미지, 학습 언어 및 대화 모드를 초기화합니다. 대화 기록과 스토어 구독은 유지됩니다.';

  @override
  String get settingAccountRetention => '서버 동기화를 중지합니다. 기기의 대화 기록과 설정은 유지됩니다.';

  @override
  String get settingPhotoCamera => '사진 촬영';

  @override
  String get settingPhotoLibrary => '사진 선택';

  @override
  String get settingPhotoRemove => '사진 삭제';

  @override
  String get settingPhotoError =>
      '이미지를 불러올 수 없습니다. 10 MiB 및 1600만 화소 이하의 JPEG 또는 PNG를 선택하세요.';

  @override
  String get settingPhotoAccessError =>
      '이미지를 선택할 수 없습니다. 기기의 권한 설정과 저장 공간을 확인하세요.';

  @override
  String get settingCameraExplanation => '프로필 사진을 촬영하기 위해 카메라를 사용합니다.';

  @override
  String get settingUnavailable => '이 기능은 아직 사용할 수 없습니다.';

  @override
  String get settingDiscardChanges => '저장하지 않은 변경 사항을 버리시겠습니까?';

  @override
  String get settingDiscard => '버리기';

  @override
  String get startupSaving => '저장 중…';

  @override
  String get startupRetry => '다시 시도';

  @override
  String get startupClose => '닫기';

  @override
  String get startupLoadError =>
      '저장된 설정을 읽지 못했습니다. 데이터는 변경되지 않았습니다. 기기의 잠금을 해제한 후 다시 시도해 주세요.';

  @override
  String get startupSaveError => '저장하지 못했습니다. 이 화면에서 다시 시도해 주세요.';

  @override
  String get termsDraftNotice => '개발용 임시 문서입니다. 정식 버전이 공개되면 다시 동의를 받습니다.';

  @override
  String get termsLoadError => '문서를 불러오지 못했습니다. 전문을 확인할 수 있을 때까지 동의할 수 없습니다.';

  @override
  String get termsDeclined => '동의하지 않아 앱 사용이 시작되지 않았습니다. 앱을 닫아 주세요.';

  @override
  String get initialSettingsNameError =>
      '앞뒤 공백을 제외하고 유니코드 문자 1~32자를 입력해 주세요. 줄바꿈과 제어 문자는 사용할 수 없습니다.';

  @override
  String get initialSettingsEntitlementUnknown =>
      '이용 권한을 확인할 수 없습니다. 일본어 또는 영어의 일상 대화를 기기 설정으로 저장할 수 있습니다. 유료 항목은 권한 확인 후 선택할 수 있으며 현재 플랜은 변경되지 않았습니다.';

  @override
  String get initialSettingsChecking => '이용 권한 확인 중…';

  @override
  String get initialSettingsSelectionUnavailable =>
      '이 항목은 해당 이용 권한 확인이 필요합니다. 이용 가능한 언어와 대화 모드를 다시 선택해 주세요.';

  @override
  String get homeUnavailable =>
      '이 기능은 아직 사용할 수 없습니다. 이 개발 버전에서는 AI 채팅, 통화 및 구매를 제공하지 않습니다.';

  @override
  String get appTitle => 'HaloLang';

  @override
  String get homeGreeting => 'AI와 대화하며 외국어를 연습해 보세요';

  @override
  String get mockPreview => '화면 미리보기 · 통신 및 저장 없음';

  @override
  String get mockPreviewLanguage => '미리보기 표시 언어';

  @override
  String get mockScreenList => '화면 목록';

  @override
  String get mockNoAction => '화면 미리보기입니다. 전송, 저장, 구매, 삭제 및 기기 기능 사용은 하지 않습니다.';

  @override
  String get mockBack => '뒤로';

  @override
  String get mockHome => '홈';

  @override
  String get mockChat => '채팅';

  @override
  String get mockCalls => '통화';

  @override
  String get calendarTitle => '학습 캘린더';

  @override
  String get calendarNavigationLabel => '캘린더';

  @override
  String get calendarPreviousMonth => '이전 달';

  @override
  String get calendarNextMonth => '다음 달';

  @override
  String get calendarChatHeading => '채팅';

  @override
  String get calendarCallHeading => '통화';

  @override
  String get calendarNoFeedback => '이 날짜에는 아직 피드백이 없습니다.';

  @override
  String get calendarGenerateChatFeedback => '채팅 피드백 업데이트';

  @override
  String get calendarChatFeedbackConsent =>
      '이날 채팅에서 보낸 메시지 중 이 기기에 저장된 최근 메시지를 OpenAI에 전송해 피드백을 생성합니다. 결과는 이 기기에 저장되며 이 화면에서 삭제할 수 있습니다.';

  @override
  String get calendarDeleteFeedback => '이 날짜의 피드백 삭제';

  @override
  String get calendarDeleteFeedbackConfirmation =>
      '이 날짜의 피드백 결과만 삭제합니다. 대화 기록은 삭제되지 않습니다.';

  @override
  String get calendarUnavailable => '캘린더 피드백을 불러오지 못했습니다.';

  @override
  String get calendarCallFeedbackFailed =>
      '통화 피드백을 저장하지 못했습니다. 통화 화면에서 다시 시도해 주세요.';

  @override
  String get callFeedbackInsufficient => '통화 중 발화가 부족하여 피드백을 만들 수 없습니다.';

  @override
  String get mockSettings => '설정';

  @override
  String get mockSplash => '시작 화면';

  @override
  String get mockWelcome => '환영합니다!';

  @override
  String get mockHomeDescription => '채팅이나 통화로\n대화 연습을 시작해 보세요.';

  @override
  String get mockHomeSettingsNote => '선택한 언어와 대화 모드 설정으로 시작합니다.';

  @override
  String get mockStartChat => '채팅하기';

  @override
  String get mockStartCall => '통화하기';

  @override
  String get mockChatDescription => '메시지로\n편하게 대화 연습';

  @override
  String get mockCallDescription => '목소리로\n실전 대화 연습';

  @override
  String get mockJapanese => '日本語';

  @override
  String get mockEnglish => 'English';

  @override
  String get mockChinese => '中文';

  @override
  String get mockKorean => '한국어';

  @override
  String get mockDaily => '일상 대화';

  @override
  String get mockBusiness => '비즈니스 대화';

  @override
  String get mockAll => '전체';

  @override
  String get mockTutorial => '이용 안내';

  @override
  String mockTutorialTitle(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': 'AI와 편안하게\n외국어로 대화해요',
      'two': '먼저,\n가벼운 메시지부터.',
      'three': '네 가지 언어로\n대화를 즐겨요',
      'other': '아직 잘 말하지 못해도\n괜찮아요.',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBody(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': '당신의 대화 상대는 AI.\n언제든 부담 없이 대화를 즐겨 보세요.',
      'two': '바로 말하기가 조금 긴장된다면,\n채팅부터 천천히 시작해 보세요.',
      'three': '일상 대화부터 비즈니스까지.\n원하는 언어로 나다운 대화를 나눠요.',
      'other': '나만의 속도로 한 걸음씩.\nHaloLang에서 첫 대화를 시작해 보세요.',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialConcern(String concern) {
    String _temp0 = intl.Intl.selectLogic(concern, {
      'mistakes': '틀리면 어떡하지…',
      'other': '할 말이 생각나지 않으면…',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBenefit(String benefit) {
    String _temp0 = intl.Intl.selectLogic(benefit, {
      'anytime': '언제든 편하게 대화해요',
      'pace': '나만의 속도로 즐겨요',
      'other': '조금씩 말하기에 자신감을 키워요',
    });
    return '$_temp0';
  }

  @override
  String mockPagePosition(int page, int total) {
    return '$total페이지 중 $page페이지';
  }

  @override
  String get mockGetStarted => '시작하기';

  @override
  String get mockLegalTitle => '이용약관 및 개인정보 처리방침';

  @override
  String get mockTerms => '이용약관';

  @override
  String get mockPrivacy => '개인정보 처리방침';

  @override
  String get mockDocumentNotice => '레이아웃 확인용 샘플입니다. 정식 법률 문서나 사업자 정보가 아닙니다.';

  @override
  String get mockTermsBody =>
      '1. 서비스 소개\nHaloLang은 AI와 채팅 및 음성 대화를 즐기는 앱입니다.\n\n2. 이용 안내\nAI의 응답은 정확하지 않을 수 있습니다. 개인정보나 비밀정보를 공유하지 마세요.\n\n3. 유료 플랜\n구매와 구독 취소는 각 스토어의 절차를 따릅니다.\n\n이 미리보기는 동의 정보를 저장하지 않습니다. 정식 약관은 출시 전에 확정합니다.';

  @override
  String get mockPrivacyBody =>
      '필요한 최소한의 대화 및 설정 정보만 취급합니다. 저장, 보관 기간, 외부 AI 처리에 대한 정식 방침은 출시 전에 확정합니다.\n\n이 화면 미리보기는 입력 내용을 외부로 전송하거나 기기에 영구 저장하지 않습니다.';

  @override
  String get mockAgree => '동의하고 계속';

  @override
  String get mockDisagree => '동의하지 않음';

  @override
  String get mockInitialSettings => '초기 설정';

  @override
  String get mockInitialDescription => '이름과 언어를 설정하고\n나에게 맞는 대화를 시작하세요.';

  @override
  String get mockProfile => '프로필 설정';

  @override
  String get mockName => '이름';

  @override
  String get mockNameHint => '닉네임을 입력하세요';

  @override
  String get mockSampleName => 'Emma';

  @override
  String get mockLanguage => '언어';

  @override
  String get mockLanguageHint => '연습할 언어를 선택합니다. 앱의 표시 언어는 변경되지 않습니다.';

  @override
  String get mockOccupation => '직업';

  @override
  String get mockOccupationStudent => '학생';

  @override
  String get mockOccupationEmployee => '회사원';

  @override
  String get mockOccupationSelfEmployed => '자영업자';

  @override
  String get mockOccupationHomemaker => '전업주부';

  @override
  String get mockOccupationOther => '기타';

  @override
  String get mockMode => '대화 모드';

  @override
  String get mockModeHint => '주로 연습하고 싶은 대화 상황을 선택하세요.';

  @override
  String get mockSelectionNotice =>
      '선택은 화면 확인용입니다. 이용 권한을 확인하거나 설정을 저장하지 않습니다.';

  @override
  String get mockCompleteSetup => '설정을 마치고 시작';

  @override
  String get mockSave => '저장';

  @override
  String get mockPhoto => '프로필 이미지 변경';

  @override
  String get mockAI => 'AI';

  @override
  String get mockMaleVoice => '남성 목소리';

  @override
  String get mockFemaleVoice => '여성 목소리';

  @override
  String get mockVoiceDescription => '선택한 언어로 AI와 대화를 즐겨 보세요.';

  @override
  String get mockRandomCall => '랜덤 통화';

  @override
  String get mockRandomDescription => '추천 목소리로 바로 통화하기';

  @override
  String get mockNewChat => '새 채팅';

  @override
  String get mockToday => '오늘';

  @override
  String get mockYesterday => '어제';

  @override
  String get mockSampleTime => '10:30';

  @override
  String get mockMessageTime => '10:25';

  @override
  String mockUnreadCount(int count) {
    return '$count';
  }

  @override
  String mockMessage(String message) {
    String _temp0 = intl.Intl.selectLogic(message, {
      'greeting': '안녕하세요! 오늘 하루 어떠셨어요?',
      'reply': '안녕하세요! 오늘 카페에 갔어요.',
      'question': '좋네요. 무엇을 주문하셨나요?',
      'answer': '카페라테와 치즈케이크요!',
      'other': '멋지네요! 카페에서 보내는 시간은 여유로워서 좋죠.',
    });
    return '$_temp0';
  }

  @override
  String get mockMessageHint => '메시지 입력...';

  @override
  String get mockEmoji => '키보드로 이모지 입력';

  @override
  String get mockSend => '전송';

  @override
  String get mockMore => '더 보기';

  @override
  String get mockDeleteConversation => '이 대화 삭제';

  @override
  String get chatDeleteConfirmation =>
      '이 대화와 메시지 및 모든 날짜의 채팅·통화 일일 회고가 전부 삭제됩니다. 다른 대화의 회고도 삭제됩니다.';

  @override
  String get chatDeleteFailed =>
      '삭제를 완료하지 못했습니다. 앱을 다시 열어 확인하고 대화가 남아 있으면 다시 삭제해 주세요.';

  @override
  String get chatDataSharingTitle => '채팅 내용 전송 안내';

  @override
  String get chatDataSharingDetail =>
      'AI 답변을 생성하기 위해 입력한 메시지와 최근 채팅 내용을 HaloLang 서버를 통해 OpenAI로 전송합니다. 동의는 기기에 저장되며 안내 내용이 중요하게 변경되면 다시 확인합니다.';

  @override
  String get chatDataSharingAccept => '동의하고 전송';

  @override
  String get chatPaidPlanRequired =>
      '이 채팅에서 메시지를 보내려면 스탠더드 또는 프리미엄 플랜이 필요합니다. 채팅 기록은 계속 볼 수 있습니다.';

  @override
  String get mockFeedback => '대화 돌아보기';

  @override
  String get mockReviewConversation => '이번 대화 돌아보기';

  @override
  String get videoCallTitle => '통화';

  @override
  String get videoCallEnded => '통화가 종료되었습니다';

  @override
  String get videoCallReturn => '돌아가기';

  @override
  String get videoCallCancel => '취소';

  @override
  String get videoCallStart => '통화 시작';

  @override
  String get videoCallConnecting => '연결 중…';

  @override
  String get videoCallConnected => '통화 중';

  @override
  String get videoCallEnd => '통화 종료';

  @override
  String get videoCallEndQuestion => '통화를 종료할까요?';

  @override
  String get videoCallContinue => '계속하기';

  @override
  String get videoCallMicMute => '마이크 음소거';

  @override
  String get videoCallSendTurnAndMute => '발화를 전송하고 마이크 음소거';

  @override
  String get videoCallMicUnmute => '음소거 해제';

  @override
  String get videoCallSpeakerOn => '스피커';

  @override
  String get videoCallSpeakerOff => '수화부';

  @override
  String get videoCallMicrophoneRationale => '음성 대화를 위해 마이크를 사용합니다.';

  @override
  String get videoCallRealtimeNotice =>
      '음성은 OpenAI Realtime API로 직접 전송됩니다. 안전성 검사는 통화와 동시에 진행되므로 문제가 감지되기 전에 AI 음성이 재생될 수 있습니다. 문제가 감지되면 통화를 중지합니다.';

  @override
  String get videoCallQwenValidationNotice =>
      '검증용 통화입니다. 마이크가 켜져 있는 동안 음성이 PC의 검증용 중계를 거쳐 Alibaba Cloud Model Studio(Qwen Realtime, 싱가포르)로 전송되며 발화 종료를 자동 감지합니다. 음소거하면 음성 전송이 중지됩니다. Qwen의 입력 전사를 OpenAI Moderation으로 검사하며, 통과한 경우에만 답변을 생성합니다. AI 답변 텍스트도 재생 전에 검사하고, 통과한 전체 답변 음성만 재생합니다. HaloLang 중계는 음성과 대화 내용을 저장하지 않습니다(각 서비스의 취급은 각 사의 조건을 따릅니다). 동의는 이 기기에 저장되며, 중요한 내용이 변경되면 다시 확인합니다.';

  @override
  String get videoCallClosedTestNotice =>
      '비공개 테스트 통화입니다. 마이크가 켜져 있으면 HaloLang 중계를 통해 Alibaba Cloud Model Studio(Qwen Realtime, 싱가포르)로 음성을 보냅니다. OpenAI Moderation으로 입력 전사와 AI 응답을 검사하고 통과한 응답만 재생합니다. 음소거하면 음성 전송이 중지됩니다. 동의와 통화 기록은 기기에 저장됩니다.';

  @override
  String get videoCallOnDeviceNotice =>
      '음성은 기기에서 인식하고 합성하며 외부로 전송하지 않습니다. 인식된 텍스트는 안전성 검사와 답변 생성을 위해 HaloLang 서버를 통해 OpenAI로 전송됩니다. 대화 기록은 마지막 업데이트부터 90일간 보관되며 설정에서 삭제할 수 있습니다. 동의는 기기에 저장되며 안내 내용이 중요하게 변경되면 다시 확인합니다.';

  @override
  String get videoCallConsentAgree => '동의하고 통화 시작';

  @override
  String get videoCallTranslationUnavailable => '현재 번역을 사용할 수 없습니다.';

  @override
  String get videoCallMonthlyCostLimit =>
      '이번 달 통화 이용 한도에 도달했습니다. 다음 달 초(UTC)에 다시 이용할 수 있습니다.';

  @override
  String get videoCallConnectionFailure =>
      '통화에 연결할 수 없습니다. 네트워크를 확인한 후 다시 시도해 주세요.';

  @override
  String get videoCallAuthorizationFailure => '통화를 사용할 수 없습니다. 이용 권한을 확인해 주세요.';

  @override
  String get videoCallFeaturePaused =>
      '현재 통화 기능이 일시 중지되어 있습니다. 잠시 후 다시 시도해 주세요.';

  @override
  String get videoCallUsageLimit => '통화 이용 한도에 도달했습니다. 잠시 후 다시 시도해 주세요.';

  @override
  String get videoCallCapacityBusy => '현재 통화가 혼잡합니다. 잠시 후 다시 시도해 주세요.';

  @override
  String get videoCallUnavailable => '현재 통화 서비스를 사용할 수 없습니다.';

  @override
  String get videoCallAudioFailure => '오디오를 시작할 수 없습니다. 마이크와 스피커 설정을 확인해 주세요.';

  @override
  String get videoCallPermissionFailure => '마이크 권한이 있어야 통화를 시작할 수 있습니다.';

  @override
  String get videoCallPermissionPermanentlyDenied =>
      '마이크 사용이 허용되지 않았습니다. 기기 설정에서 허용해 주세요.';

  @override
  String get videoCallOpenSettings => '기기 설정 열기';

  @override
  String get videoCallSessionExpired => '통화 세션이 만료되어 통화가 종료되었습니다.';

  @override
  String get videoCallSettingsFailure => '설정을 열 수 없습니다. 기기 설정에서 마이크를 허용해 주세요.';

  @override
  String get videoCallStopUnconfirmed => '통화 연결이 종료되었는지 확인할 수 없습니다.';

  @override
  String get videoCallSafetyBlocked => '안전성 문제가 감지되어 통화가 종료되었습니다.';

  @override
  String get videoCallWaiting => 'AI 응답을 기다리는 중…';

  @override
  String get videoCallNoTranscript => '아직 자막이 없습니다.';

  @override
  String get videoCallYou => '나';

  @override
  String get videoCallAssistant => 'AI';

  @override
  String get mockEndCallQuestion => '통화를 종료할까요?';

  @override
  String get mockEndCall => '종료';

  @override
  String get mockContinue => '계속';

  @override
  String get mockCallTime => '03:24';

  @override
  String get mockCallPreview => '표시 샘플 · 연결 및 녹음 없음';

  @override
  String get mockCallOriginal => '주말에는 무엇을 하는 것을 좋아하세요?';

  @override
  String get mockCallTranslation => '주말에는 무엇을 하는 것을 좋아하세요?';

  @override
  String get mockSubtitles => '자막';

  @override
  String get mockTranslation => '번역';

  @override
  String get mockUnmute => '음소거 해제';

  @override
  String get mockMute => '음소거';

  @override
  String get mockSpeaker => '스피커';

  @override
  String get mockCallSettings => '통화 및 돌아보기';

  @override
  String get mockCallFeedback => '통화 후 돌아보기';

  @override
  String get mockDataManagement => '데이터 관리';

  @override
  String get mockDeleteHistory => '모든 대화 기록 삭제';

  @override
  String get mockResetProfile => '프로필 초기화';

  @override
  String get mockDeleteAccount => '서버 계정 삭제';

  @override
  String get mockLogin => '로그인';

  @override
  String get accountTitle => '계정';

  @override
  String get accountDeletionLiveDetail =>
      '서버 계정, 채팅 맥락 및 관련 데이터를 삭제합니다. 요청이 접수되면 서버 기능을 이용할 수 없으며, 이 기기의 프로필과 설정은 유지됩니다.';

  @override
  String get accountDeletionConfirm => '계정 및 서버 데이터 삭제에 동의합니다';

  @override
  String get accountDeletionPending => '삭제 요청이 접수되었습니다. 몇 분 정도 걸릴 수 있습니다.';

  @override
  String get accountDeletionRetrying => '서버가 삭제를 재시도하고 있습니다. 잠시 후 상태를 확인하세요.';

  @override
  String get accountDeletionCompleted => '서버 계정과 관련 데이터가 삭제되었습니다.';

  @override
  String get accountDeletionUnknown => '이 기기에서 삭제 요청을 확인할 수 없습니다.';

  @override
  String get accountDeletionCheck => '삭제 상태 확인';

  @override
  String get accountDeletionClearReceipt => '이 기기에서 접수 기록 지우기';

  @override
  String get accountDeletionRecentLogin =>
      '계정을 삭제하려면 계정 화면에서 로그아웃하고 다시 로그인하세요.';

  @override
  String get accountDeletionCleanupFailed =>
      '삭제 요청은 접수되었지만 기기의 로그인 정보를 삭제하지 못했습니다. 삭제 상태를 다시 확인하세요.';

  @override
  String get accountDeletionOperationFailed =>
      '삭제 상태를 확인할 수 없습니다. 잠시 후 다시 확인하세요.';

  @override
  String get aiReportTitle => '응답 신고';

  @override
  String get aiReportDetail =>
      '사유를 선택하면 신고가 전송됩니다. 응답 ID와 사유만 전송되며 대화 내용은 전송되지 않습니다.';

  @override
  String get aiReportHarmful => '위험하거나 유해한 내용';

  @override
  String get aiReportSexual => '성적인 내용';

  @override
  String get aiReportHate => '차별 또는 괴롭힘';

  @override
  String get aiReportOther => '기타';

  @override
  String get aiReportAccepted => '신고가 접수되었습니다.';

  @override
  String get aiReportExpired => '이 응답은 더 이상 신고할 수 없습니다.';

  @override
  String get aiReportFailed => '신고를 보내지 못했습니다. 다시 시도하세요.';

  @override
  String get accountLoginDetail => '채팅을 이용하려면 브라우저에서 HaloLang에 로그인하세요.';

  @override
  String get accountEmail => '이메일 주소';

  @override
  String get accountPassword => '비밀번호';

  @override
  String get accountNewPassword => '새 비밀번호';

  @override
  String get accountVerificationCode => '인증 코드';

  @override
  String get accountAuthenticatorSetup => '인증 앱에 이 키를 입력하세요.';

  @override
  String get accountSmsMfa => '문자';

  @override
  String get accountEmailMfa => '이메일';

  @override
  String get accountAuthenticatorMfa => '인증 앱';

  @override
  String get accountContinue => '계속';

  @override
  String get accountBackToLogin => '로그인으로 돌아가기';

  @override
  String get accountPasswordResetComplete => '비밀번호가 변경되었습니다. 로그인하세요.';

  @override
  String get accountSendResetCode => '인증 코드 보내기';

  @override
  String get accountForgotPassword => '비밀번호를 잊으셨나요?';

  @override
  String get accountLogoutDetail =>
      '로그아웃하면 이 기기에 표시된 채팅 기록이 지워집니다. 서버에 저장된 대화 데이터는 삭제되지 않습니다.';

  @override
  String get accountLogout => '로그아웃';

  @override
  String get accountOperationFailed => '계정 작업을 완료하지 못했습니다. 다시 시도해 주세요.';

  @override
  String get accountFieldsRequired => '필수 항목을 입력해 주세요.';

  @override
  String get accountSessionExpired => '세션이 만료되었습니다. 다시 로그인해 주세요.';

  @override
  String get accountRevocationFailed => '이 기기에서 로그아웃했지만 서버 세션을 무효화하지 못했습니다.';

  @override
  String get chatServerDataSharingDetail =>
      'AI 답변을 생성하기 위해 HaloLang은 메시지와 대화 맥락을 OpenAI로 보냅니다. 다음 답변에 사용할 최근 대화 맥락은 HaloLang 서버에 일정 기간 저장됩니다. 동의는 기기에 저장되며 안내 내용이 중요하게 변경되면 다시 확인합니다.';

  @override
  String get chatServerDeleteConfirmation =>
      '이 기기와 서버에서 이 대화와 메시지를 삭제하고, 모든 날짜의 채팅·통화 일일 회고도 전부 삭제합니다. 다른 대화의 회고도 삭제됩니다.';

  @override
  String get chatHistorySavedOnServer =>
      '송수신이 완료된 메시지는 서버에 저장되며 기기에는 저장되지 않습니다. 대화의 마지막 업데이트로부터 90일이 지나면 열람할 수 없습니다.';

  @override
  String get chatHistoryLoadError => '채팅 기록을 불러오지 못했습니다.';

  @override
  String get chatHistoryRefresh => '기록 새로고침';

  @override
  String get settingDeleteServerHistoryDetail =>
      '이 기기의 채팅과 이 계정의 서버 채팅 기록을 모두 삭제합니다. 프로필, 설정, 구매 내역은 변경되지 않습니다.';

  @override
  String get settingServerHistoryDeleted => '채팅 기록을 모두 삭제했습니다.';

  @override
  String get settingHistoryDeleteFailed => '채팅 기록 삭제를 완료하지 못했습니다. 다시 시도해 주세요.';

  @override
  String get settingHistoryDeleteSignIn => '서버의 채팅 기록을 삭제하려면 로그인해 주세요.';

  @override
  String get mockRetention =>
      '서버의 대화 기록과 해당 피드백은 대화의 마지막 업데이트로부터 90일이 지나면 열람할 수 없으며 이후 삭제됩니다.';

  @override
  String get mockLegalSection => '이용 정보';

  @override
  String get mockSubscription => '구독';

  @override
  String get mockFree => 'Free';

  @override
  String get mockStandard => '스탠더드 플랜';

  @override
  String get mockPremium => '프리미엄 플랜';

  @override
  String get mockFreeDescription => '가볍게 시작할 수 있는 기본 플랜입니다.';

  @override
  String get mockStandardDescription => '4개 언어로 일상 및 비즈니스 채팅을 이용할 수 있습니다.';

  @override
  String get mockPremiumDescription => '4개 언어 채팅과 음성 통화를 이용할 수 있습니다.';

  @override
  String get subscriptionChatConditions =>
      '모든 플랜에서 로그인이 필요합니다. 채팅 횟수 제한은 없지만 짧은 시간에 요청이 몰리면 일시적으로 제한될 수 있습니다.';

  @override
  String get mockFreeFeatures =>
      '일본어와 영어로 일상 텍스트 채팅만 이용할 수 있습니다. 이용 상황에 따라 무료 채팅이 일시적으로 제한될 수 있습니다.';

  @override
  String get mockStandardFeatures =>
      '일본어·영어·중국어(간체)·한국어로 일상 및 비즈니스 채팅을 고성능 모델로 이용할 수 있습니다. 남성 캐릭터만 이용할 수 있으며 음성 통화는 포함되지 않습니다.';

  @override
  String get mockPremiumFeatures =>
      '4개 언어의 일상·비즈니스 채팅과 음성 통화를 제공합니다. 통화는 하루 최대 30분, 월 최대 930분이며 남성·여성 캐릭터를 선택할 수 있습니다.';

  @override
  String get mockStandardPrice => '¥1,480 / 월(예시)';

  @override
  String get mockPremiumPrice => '¥2,680 / 월(예시)';

  @override
  String get mockPriceNotice => '가격은 검토 중인 안입니다. 이 예시 화면에서는 구매할 수 없습니다.';

  @override
  String get mockRecommended => '추천';

  @override
  String get mockViewDetails => '자세히 보기';

  @override
  String get mockPlanDetail => '플랜 상세';

  @override
  String get mockContractStatus => '구독 상태';

  @override
  String get mockContractUnverified => '미확인(미리보기에서는 구독 정보를 조회하지 않습니다)';

  @override
  String get mockPurchase => '구매';

  @override
  String get subscriptionChangePlan => '이 플랜으로 변경';

  @override
  String get mockRestore => '구매 복원';

  @override
  String get mockRenewalNotice =>
      '구독은 자동 갱신됩니다. App Store 또는 Google Play의 구독 설정에서 자동 갱신을 중지하세요. 구매 복원으로 대화 기록은 복원되지 않습니다.';

  @override
  String get subscriptionManageInStore => '스토어에서 구독 관리';

  @override
  String get subscriptionRequestRefund => '스토어에 환불 요청';

  @override
  String subscriptionExternalDestination(String url) {
    return '이동할 주소: $url';
  }

  @override
  String get subscriptionRefundNotice =>
      '환불 가능 여부는 관련 법률과 스토어 절차에 따라 구매 스토어가 결정하며, 환불을 보장하지 않습니다.';

  @override
  String get subscriptionDeletionNotice => '앱이나 기기 데이터를 삭제해도 구독은 해지되지 않습니다.';

  @override
  String get subscriptionStoreOpenFailed =>
      '페이지를 열 수 없습니다. 위에 표시된 URL을 복사해 브라우저에서 열고 자동 갱신 중지 또는 환불 요청 안내를 따르세요.';

  @override
  String get mockCommercialLaw => '특정상거래법에 따른 표시';

  @override
  String mockLegalHeading(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '판매 사업자',
      'representative': '운영 책임자',
      'address': '소재지',
      'contact': '문의처',
      'price': '판매 가격',
      'payment': '결제 방법',
      'delivery': '서비스 제공 시기',
      'cancellation': '해지(자동 갱신 중지)',
      'other': '반품 및 환불',
    });
    return '$_temp0';
  }

  @override
  String mockLegalBody(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '미확정(샘플)',
      'representative': '미확정(샘플)',
      'address': '미확정(샘플)',
      'contact': '설정의 문의하기를 이용하세요.',
      'price': '앱 내 구독 화면에서 확인할 수 있습니다.',
      'payment': 'Apple App Store 및 Google Play 결제.',
      'delivery': '정식 제공 조건은 출시 전에 확정합니다.',
      'cancellation': 'App Store 또는 Google Play의 구독 설정에서 자동 갱신을 중지할 수 있습니다.',
      'other': '각 스토어의 환불 정책과 법률 검토를 거쳐 출시 전에 확정합니다.',
    });
    return '$_temp0';
  }

  @override
  String get mockContact => '문의하기';

  @override
  String get mockCategory => '카테고리';

  @override
  String get mockSelect => '선택하세요';

  @override
  String mockContactCategory(String category) {
    String _temp0 = intl.Intl.selectLogic(category, {
      'bug': '오류 신고',
      'purchase': '구매 및 구독',
      'account': '계정 및 삭제',
      'ai': 'AI 응답 신고',
      'other': '기타',
    });
    return '$_temp0';
  }

  @override
  String get mockContactBody => '문의 내용';

  @override
  String get mockContactHint => '문의 내용을 입력하세요';

  @override
  String get mockReplyEmail => '답변 이메일(선택)';

  @override
  String get mockEmailHint => 'name@example.com';

  @override
  String get mockReplyHint => '이메일이 없으면 개별 답변을 드릴 수 없습니다.';

  @override
  String get mockContactSafety =>
      '비밀번호, 인증 토큰, 구매 토큰 또는 불필요한 개인정보를 입력하지 마세요. 대화 기록과 기기 정보는 자동 전송되지 않습니다.';

  @override
  String get contactAccepted => '문의가 접수되었습니다.';

  @override
  String get subscriptionPending => '스토어 또는 서버에서 구매를 확인하는 중입니다.';

  @override
  String get subscriptionCanceled => '구매가 취소되었습니다.';

  @override
  String get subscriptionVerified => '구매가 확인되었습니다.';

  @override
  String get subscriptionUnverified => '이 계정의 유효한 구매를 확인하지 못했습니다.';

  @override
  String subscriptionMonthlyPrice(String price) {
    return '월 $price';
  }

  @override
  String get subscriptionTrialNotice =>
      '자격이 있는 고객에게 3일 무료 체험이 제공됩니다. 체험 종료 후 표시된 월 요금으로 자동 갱신됩니다. 자격은 스토어에서 판단합니다.';

  @override
  String get subscriptionRestoreWaiting => '스토어의 복원 결과를 기다리는 중입니다.';

  @override
  String get subscriptionSalesPaused =>
      '유료 플랜은 아직 판매하지 않습니다. 기존 구매는 복원할 수 있습니다.';

  @override
  String get feedbackConsent =>
      '이 채팅에서 이 기기에 저장된 최근 메시지를 OpenAI에 보내 분석합니다. 결과는 이 기기에 저장되며 여기서 또는 채팅을 삭제하여 지울 수 있습니다. 피드백 생성에는 채팅과 별도의 일일 한도가 있습니다.';

  @override
  String get feedbackDeleteConfirmation => '원래 채팅은 유지하고 이 피드백만 삭제합니다.';

  @override
  String get feedbackInformational =>
      '이 AI 피드백은 이번 대화에 대한 참고 자료이며 전체 언어 능력을 평가하지 않습니다.';

  @override
  String get feedbackInsufficient =>
      '피드백을 만들 자료가 부족합니다. 대화를 더 나눈 후 다시 시도해 주세요.';

  @override
  String get feedbackPlanRequired => '피드백을 생성하려면 스탠더드 이상 요금제가 필요합니다.';

  @override
  String get feedbackUnscored => '평가 자료 부족';

  @override
  String feedbackPracticeHint(String hint) {
    String _temp0 = intl.Intl.selectLogic(hint, {
      'varyVocabulary': '같은 뜻을 다른 단어로도 표현해 보세요.',
      'addReason': '이유를 짧게 덧붙여 보세요.',
      'shorterSentences': '긴 문장을 짧은 문장으로 나눠 보세요.',
      'checkGrammar': '주어와 동사의 관계를 확인해 보세요.',
      'other': '상대방에게 이어지는 질문을 해 보세요.',
    });
    return '$_temp0';
  }

  @override
  String get feedbackStrength => '이번 대화에서 관찰된 강점';

  @override
  String get feedbackNextStep => '다음에 시도해 볼 점';

  @override
  String feedbackEvidenceMessage(int messageIndex) {
    return '근거: 발화 $messageIndex';
  }

  @override
  String feedbackEvidenceCallMessage(int sessionIndex, int messageIndex) {
    return '$sessionIndex번째 통화, 발화 $messageIndex';
  }

  @override
  String get contactInvalid => '입력 내용을 확인해 주세요.';

  @override
  String get contactFailed =>
      '접수 여부를 확인하지 못했습니다. 입력 내용은 유지되며 같은 내용으로 다시 시도할 수 있습니다.';

  @override
  String get mockAccountRetention =>
      '서버 동기화가 중지됩니다. 기기의 대화 기록과 설정은 유지됩니다. 이 미리보기는 삭제 요청을 전송하지 않습니다.';

  @override
  String get mockAccountWarning =>
      '계정을 삭제해도 구독은 해지되지 않으며 요금이 계속 청구될 수 있습니다. 자동 갱신을 중지하려면 App Store 또는 Google Play에서 별도로 해지하세요. 삭제 후 유료 기능을 이용하려면 구매 재검증이 필요할 수 있습니다.';

  @override
  String get mockManageSubscription => '스토어 구독 관리';

  @override
  String get mockAccountAcknowledgement => '구독은 별도로 해지해야 함을 이해했습니다';

  @override
  String get mockFeedbackDate => '2026년 11월 20일 10:30(샘플)';

  @override
  String get mockFeedbackNotice =>
      'AI 참고 정보의 표시 샘플이며 전체 언어 능력 평가가 아닙니다. 실제 대화 분석은 하지 않았습니다.';

  @override
  String mockFeedbackAxis(String axis) {
    String _temp0 = intl.Intl.selectLogic(axis, {
      'vocabulary': '어휘력',
      'structure': '문장 구성력',
      'clarity': '전달력',
      'grammar': '문법 사용',
      'other': '자연스러운 표현',
    });
    return '$_temp0';
  }

  @override
  String mockScore(int value) {
    return '$value / 5';
  }

  @override
  String get mockFeedbackSummary => '일상적인 주제에 대해 짧고 명확한 문장으로 생각을 표현했습니다.';

  @override
  String get mockHints => '다음 대화를 위한 힌트';

  @override
  String get mockFeedbackHints =>
      '• 짧은 이유를 덧붙여 대화를 풍성하게 해 보세요.\n\n• 상대방에게도 질문해 보세요.';

  @override
  String get mockDeleteFeedback => '이 돌아보기 삭제';

  @override
  String get mockErrorTitle => '연결할 수 없습니다';

  @override
  String get mockErrorBody => '인터넷 연결을 확인하고\n다시 시도하세요.';

  @override
  String get mockRetry => '다시 시도';

  @override
  String get chatEmpty => '메시지를 보내 대화를 시작하세요.';

  @override
  String get chatInputHint => '메시지 입력...';

  @override
  String get chatSend => '메시지 보내기';

  @override
  String get chatRetry => '다시 시도';

  @override
  String get chatSending => '전송 중';

  @override
  String get chatStreaming => '응답 생성 중...';

  @override
  String get chatTypingIndicator => '...';

  @override
  String get chatMessageFailed => '메시지 전송 실패';

  @override
  String get chatInterrupted => '응답이 중단되었습니다';

  @override
  String get chatMessageTooLong => '메시지는 2,000자 이내로 입력해 주세요.';

  @override
  String get chatUnavailable => '채팅 서비스를 사용할 수 없습니다. 설정을 확인한 후 다시 시도해 주세요.';

  @override
  String get chatInvalidInput => '메시지를 확인한 후 다시 시도해 주세요.';

  @override
  String get chatSafetyBlocked => '안전상의 이유로 이 응답을 표시할 수 없습니다. 다른 내용을 입력해 주세요.';

  @override
  String get chatAuthenticationFailed => '세션을 확인할 수 없습니다. 다시 시도해 주세요.';

  @override
  String get chatAppCheckFailed => '앱 확인에 실패했습니다. 앱을 다시 시작해 주세요.';

  @override
  String get chatRateLimited => '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.';

  @override
  String get chatQuotaExceeded => '사용 한도에 도달했습니다.';

  @override
  String get chatFreeMonthlyBudget =>
      '이 계정의 이번 달 무료 채팅 한도에 도달했습니다. 다음 달 초(UTC)부터 다시 이용할 수 있습니다.';

  @override
  String get chatRequestConflict => '다른 응답 처리와 충돌했습니다. 다시 시도해 주세요.';

  @override
  String get chatTimedOut => '응답 시간이 초과되었습니다. 다시 시도해 주세요.';

  @override
  String get chatServiceUnavailable => '현재 서비스를 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.';

  @override
  String get chatNetworkError => '통신에 실패했습니다. 네트워크를 확인한 후 다시 시도해 주세요.';

  @override
  String get chatUnknownError => '오류가 발생했습니다. 다시 시도해 주세요.';

  @override
  String chatRetryAt(String time) {
    return '$time 이후 다시 시도할 수 있습니다.';
  }

  @override
  String get chatProfileLoadError => '학습 설정을 불러오지 못했습니다.';

  @override
  String get chatListEmpty => '아직 대화가 없습니다. 새 채팅을 시작해 보세요.';

  @override
  String get chatListNoMatches => '이 필터에 해당하는 대화가 없습니다.';

  @override
  String get chatListNoMessages => '아직 메시지가 없습니다';

  @override
  String get chatConversationUnavailable => '기록에서 이 대화를 열 수 없습니다.';

  @override
  String get chatNotSaved =>
      '대화는 앱이 실행 중일 때만 유지되며 기기에 저장되지 않습니다. 앱을 종료하면 사라집니다.';

  @override
  String get occupationSelectNotice =>
      '선택 사항입니다. 유료 플랜의 비즈니스 회화에서 직업별 장면을 연습할 때만 직업 종류를 서버로 전송합니다.';

  @override
  String get chatScenarioPick => '장면 선택';

  @override
  String get chatScenarioPickerTitle => '연습할 업무 장면';

  @override
  String get chatScenarioRandom => '랜덤으로 선택';

  @override
  String get chatScenarioNone => '일반 회화';

  @override
  String chatScenarioCounterpart(String role) {
    return '상대 역할: $role';
  }

  @override
  String chatScenarioGoal(String goal) {
    return '목표: $goal';
  }

  @override
  String get chatScenarioDisclaimer => 'AI는 가상의 상대 역할이며 전문적인 조언은 하지 않습니다.';

  @override
  String get chatScenarioNoticeTitle => '업무 장면 연습 안내';

  @override
  String get chatScenarioNoticeDetail =>
      '이 회화에서는 직업에 맞는 가상의 업무 장면으로 연습합니다. 실제 고객이나 동료의 정보, 사내 기밀, 개인정보는 입력하지 말고 가상의 내용으로 바꿔 주세요. AI는 전문적인 판단이나 조언을 하지 않습니다. 연습한 장면과 어휘 사용 현황은 학습 기록으로 저장되며 설정에서 언제든지 삭제할 수 있습니다.';

  @override
  String get chatScenarioNoticeAccept => '확인했습니다';

  @override
  String get settingLearningRecords => '학습 기록';

  @override
  String get learningRecordsTitle => '학습 기록';

  @override
  String get learningRecordsDescription =>
      'Standard / Premium의 직업별 시나리오 채팅에서 연습한 장면, 어휘, 피드백 힌트 횟수를 기록합니다. Free 플랜에서는 새로 기록되지 않지만 기존 기록은 보고 삭제할 수 있습니다. 회화 본문은 저장하지 않습니다. 기록은 마지막 사용 후 180일이 지나면 자동으로 삭제됩니다. 채팅 기록을 삭제해도 학습 기록은 삭제되지 않으므로 여기에서 삭제해 주세요.';

  @override
  String get learningRecordsEmpty =>
      '아직 학습 기록이 없습니다. 비즈니스 회화에서 직업별 장면을 선택해 연습하면 여기에 기록됩니다.';

  @override
  String get learningRecordsLoadFailed => '학습 기록을 불러오지 못했습니다.';

  @override
  String get learningRecordsRetry => '다시 시도';

  @override
  String learningRecordsPracticedScenes(int count, int total) {
    return '연습한 장면 $count / $total';
  }

  @override
  String get learningRecordsHints => '피드백 힌트';

  @override
  String learningRecordsHintCount(int count) {
    return '$count회';
  }

  @override
  String learningRecordsLastUsed(String date) {
    return '마지막 사용: $date';
  }

  @override
  String get learningRecordsNone => '아직 없음';

  @override
  String get learningRecordsCatalogUnavailable => '장면과 어휘 이름을 불러오지 못했습니다.';

  @override
  String get learningRecordsDelete => '이 기록 삭제';

  @override
  String get learningRecordsDeleteAll => '모두 삭제';

  @override
  String get learningRecordsDeleteTitle => '이 학습 기록을 삭제할까요?';

  @override
  String learningRecordsDeleteDetail(String target) {
    return '\"$target\" 학습 기록을 삭제합니다. 채팅 기록은 삭제되지 않습니다.';
  }

  @override
  String get learningRecordsDeleteConfirm => '삭제';

  @override
  String get learningRecordsDeleteFailed => '삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.';

  @override
  String get chatScenarioNotAvailable =>
      '이용 중인 플랜에서는 이 장면을 사용할 수 없습니다. 플랜을 확인하거나 일반 회화로 계속해 주세요.';

  @override
  String learningRecordsRecordTarget(String occupation, String language) {
    return '$occupation · $language';
  }

  @override
  String get learningRecordsVocabulary => '어휘';

  @override
  String get learningRecordsVocabularyUsed => '사용함';

  @override
  String get learningRecordsVocabularyPresented => '제시됨・미사용';

  @override
  String get learningRecordsDeleteAllTitle => '모든 학습 기록을 삭제할까요?';

  @override
  String get learningRecordsDeleteAllDetail =>
      '이 작업은 되돌릴 수 없습니다. 채팅 기록은 삭제되지 않습니다.';

  @override
  String get learningRecordsDeleted => '학습 기록을 삭제했습니다.';

  @override
  String get learningRecordsRateLimited => '요청이 많습니다. 잠시 기다린 후 다시 시도해 주세요.';

  @override
  String get occupationNotSelected => '선택 안 함';

  @override
  String get externalAiConsentTitle => '외부 AI 처리에 대하여';

  @override
  String get externalAiConsentDraftNotice =>
      '개발용 임시 문서입니다. 정식판 공개 시 다시 동의를 확인합니다.';

  @override
  String get externalAiConsentIntro =>
      'HaloLang의 AI 대화 기능은 입력한 내용을 외부 AI 서비스로 보내 처리합니다. HaloLang은 보낸 내용을 학습이나 품질 개선에 사용하지 않습니다. 외부 AI 서비스의 처리 방식은 개인정보 처리방침을 확인하세요.';

  @override
  String get externalAiConsentSessionNotice =>
      '동의한 후에도 앱이 다시 시작되면 동의 여부를 다시 확인합니다.';

  @override
  String get externalAiConsentChatTitle => '채팅';

  @override
  String get externalAiConsentChatBody =>
      '채팅 내용과 대화 맥락을 HaloLang 서버를 거쳐 OpenAI로 일시적으로 보내 안전성 확인과 응답 생성에 사용합니다.';

  @override
  String get externalAiConsentCallTitle => '음성 통화(제공 시)';

  @override
  String get externalAiConsentCallBody =>
      '마이크 음성을 AWS의 중계를 거쳐 Qwen Realtime으로 보내 음성 인식, 응답 생성, 음성 합성에 사용합니다. 받아쓰기와 AI 응답은 OpenAI에서 안전성을 확인합니다. 카메라 영상은 보내지 않습니다.';

  @override
  String get externalAiConsentFeedbackTitle => '대화 돌아보기';

  @override
  String get externalAiConsentFeedbackBody =>
      '돌아보기를 만들 때 대화 텍스트를 HaloLang 서버를 거쳐 OpenAI로 일시적으로 보내 안전성 확인과 돌아보기 생성에 사용합니다.';

  @override
  String get externalAiConsentHandlingTitle => '저장 및 보존';

  @override
  String get externalAiConsentHandlingBody =>
      '대화 내용은 HaloLang 서버에 기록으로 저장하지 않습니다. 외부 AI 서비스는 부정 이용 감시 등을 위해 일정 기간 데이터를 보관할 수 있습니다. 자세한 내용은 개인정보 처리방침을 확인하세요.';

  @override
  String get externalAiConsentDeclineTitle => '동의하지 않는 경우';

  @override
  String get externalAiConsentDeclineBody =>
      '동의하지 않아도 앱을 사용할 수 있지만 채팅, 음성 통화, 돌아보기 등 AI를 사용하는 기능은 이용할 수 없습니다. 이러한 기능을 시작할 때 다시 동의할 수 있습니다.';

  @override
  String get externalAiConsentAccept => '동의합니다';

  @override
  String get externalAiConsentDecline => '동의하지 않고 계속';

  @override
  String get externalAiConsentClose => '동의하지 않고 돌아가기';

  @override
  String get externalAiConsentSaveFailed => '답변을 저장하지 못했습니다. 다시 시도해 주세요.';

  @override
  String get externalAiConsentOpen => '외부 AI 처리 설명 확인';

  @override
  String get settingExternalAiConsent => '외부 AI 처리 동의';

  @override
  String get externalAiConsentSettingsTitle => '외부 AI 처리 동의';

  @override
  String get externalAiConsentSettingsDescription =>
      '이 화면에서 외부 AI 처리 동의를 확인하거나 철회할 수 있습니다. 철회하면 채팅, 통화, 돌아보기 등의 향후 외부 AI 전송이 중단됩니다. 이미 전송된 내용은 회수되지 않을 수 있습니다. 기기 내 대화 기록과 돌아보기 결과는 이용자가 삭제하거나 보존 기간이 만료될 때까지 유지됩니다.';

  @override
  String get externalAiConsentStatusHeading => '현재 동의 상태';

  @override
  String get externalAiConsentStatusAccepted => '동의함';

  @override
  String get externalAiConsentStatusDeclined => '동의하지 않음';

  @override
  String get externalAiConsentStatusNotAnswered => '응답하지 않음';

  @override
  String get externalAiConsentStatusReconsentRequired =>
      '외부 AI 처리에 대한 동의 여부를 다시 확인해 주세요.';

  @override
  String get externalAiConsentSettingsLoadFailed =>
      '동의 상태를 확인할 수 없습니다. 다시 시도해 주세요. 상태를 확인할 수 없으면 외부 AI 전송은 허용되지 않습니다.';

  @override
  String get externalAiConsentSettingsRetry => '상태 다시 확인';

  @override
  String get externalAiConsentWithdraw => '외부 AI 처리 동의 철회';

  @override
  String get externalAiConsentWithdrawn => '동의를 철회했습니다. 향후 외부 AI 전송이 중단됩니다.';

  @override
  String get chatExternalAiConsentRequired => '채팅을 사용하려면 외부 AI 처리에 동의해야 합니다.';

  @override
  String get videoCallExternalAiConsentRequired =>
      '통화를 사용하려면 외부 AI 처리에 동의해야 합니다.';
}
