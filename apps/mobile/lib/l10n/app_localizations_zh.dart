// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Chinese (`zh`).
class AppLocalizationsZh extends AppLocalizations {
  AppLocalizationsZh([String locale = 'zh']) : super(locale);

  @override
  String get supportEmailInstructions =>
      '如需帮助或咨询个人信息请求流程，请用日语联系以下邮箱。请勿发送对话内容、音频、购买凭证、请求代码、设备 ID、密码或认证凭据。仅发送邮件无法完成身份验证或数据删除。';

  @override
  String get privacyRequestTitle => '咨询与个人信息请求';

  @override
  String get privacyRequestInstructions =>
      '请通过外部表单联系我们。表单、说明和回复仅提供日语。个人信息请求无需代码也可提交。如需核对本设备的服务器记录，请先生成代码并提交表单，再在本设备上确认。';

  @override
  String get privacyRequestOpenForm => '打开联系表单';

  @override
  String get privacyRequestIssueCode => '生成请求代码';

  @override
  String get privacyRequestCodeInstructions =>
      '代码仅在此时显示。请在表单中输入，然后在本设备上确认受理编号和代码。';

  @override
  String get privacyRequestCaseNumber => '受理编号';

  @override
  String get privacyRequestCode => '请求代码';

  @override
  String get privacyRequestConfirm => '在本设备上确认';

  @override
  String get privacyRequestConfirmed => '设备确认已完成，请求处理尚未完成。';

  @override
  String get privacyRequestInvalid => '请检查受理编号和请求代码。';

  @override
  String get privacyRequestAuthentication => '无法验证设备，请稍后重试。';

  @override
  String get privacyRequestRateLimited => '代码生成次数已达上限，请稍后重试。';

  @override
  String get privacyRequestConflict => '请求发生冲突，请检查输入内容。';

  @override
  String get privacyRequestUnavailable => '暂时无法使用，请稍后重试。';

  @override
  String get occupationOfficeWorker => '公司职员（行政・销售助理）';

  @override
  String get occupationSales => '销售';

  @override
  String get occupationSoftwareEngineer => '软件工程师';

  @override
  String get occupationHospitality => '酒店・接待服务';

  @override
  String get occupationRetail => '零售人员';

  @override
  String get occupationFoodService => '餐饮服务人员';

  @override
  String get occupationNurseCaregiver => '护理・照护人员';

  @override
  String get occupationStudentJobSeeker => '学生・求职者';

  @override
  String get occupationManager => '管理人员';

  @override
  String get occupationMarketing => '市场营销・公关';

  @override
  String get occupationCustomerSupport => '客户支持';

  @override
  String get occupationDesigner => '设计师';

  @override
  String get occupationTeacher => '教师・讲师';

  @override
  String get occupationLogistics => '物流・贸易';

  @override
  String get occupationTourismGuide => '导游・旅游业';

  @override
  String get occupationResearcher => '研究人员';

  @override
  String get occupationGovernmentPublicService => '政府机关・公务员（包括外交官及海外任职）';

  @override
  String get occupationNone => '以上均不适用';

  @override
  String get legalReleaseUnavailable => '使用条款和隐私政策尚未获批，此版本的 HaloLang 暂不可使用。';

  @override
  String get callListVoiceExamples => '声音类型示例（尚未确认是否可用）';

  @override
  String get callListProfileError => '无法加载个人资料。请检查设置或重试。';

  @override
  String get callListEntitlementError => '无法确认使用权限，不能开始通话。请重试。';

  @override
  String get callListPremiumRequired => '标准套餐和高级套餐均包含商务会话。';

  @override
  String get callListFreeRestriction => '通话仅限高级套餐使用。';

  @override
  String get callListAvailabilityUnavailable => '无法确认声音是否可用，暂时无法开始通话。';

  @override
  String get callListOpenSettings => '查看个人资料设置';

  @override
  String get settingPreviewNotice => '仅供界面预览，暂不可发送或删除。';

  @override
  String get settingNotSet => '未设置';

  @override
  String get settingPersonalDetailsNotice =>
      '职业为选填，并保存在此设备上。仅在使用职业场景时才会将职业类型发送到服务器。';

  @override
  String get settingCallFeaturesUnavailable => '可设置通话字幕、翻译和通话后的反馈。';

  @override
  String get settingFeedbackExplanation =>
      '启用后，无论字幕是否开启，通话期间都会在设备内存中临时保留您已确认的发言文本。通话结束后会将其发送至 OpenAI 生成反馈，仅将结果保存在设备上。用于分析的发言文本不会保存。关闭时会丢弃临时分析输入。您可在历史记录中删除结果。';

  @override
  String get settingFeedbackEnable => '开启设置';

  @override
  String get settingDeleteHistoryDetail => '删除此设备上的所有会话、消息和反馈。个人资料和购买状态将保留。';

  @override
  String get settingDeleteSessionHistoryDetail =>
      '删除本次应用运行期间保留的所有聊天和消息。个人资料、设置和购买状态不会更改。';

  @override
  String get settingDeleteHistoryConfirm => '删除';

  @override
  String get settingSessionHistoryDeleted => '已删除本次应用运行期间的所有聊天记录。';

  @override
  String get settingResetProfileDetail => '重置显示名称、图片、学习语言和会话模式。会话记录和商店订阅将保留。';

  @override
  String get settingAccountRetention => '停止服务器同步。设备上的会话记录和设置将保留。';

  @override
  String get settingPhotoCamera => '拍摄照片';

  @override
  String get settingPhotoLibrary => '选择照片';

  @override
  String get settingPhotoRemove => '删除照片';

  @override
  String get settingPhotoError =>
      '无法加载图片。请选择不超过 10 MiB 和 1600 万像素的 JPEG 或 PNG。';

  @override
  String get settingPhotoAccessError => '无法选择图片。请检查设备权限设置和可用存储空间。';

  @override
  String get settingCameraExplanation => '使用相机拍摄个人资料照片。';

  @override
  String get settingUnavailable => '此功能暂不可用。';

  @override
  String get settingDiscardChanges => '放弃尚未保存的更改吗？';

  @override
  String get settingDiscard => '放弃';

  @override
  String get startupSaving => '正在保存…';

  @override
  String get startupRetry => '重试';

  @override
  String get startupClose => '关闭';

  @override
  String get startupLoadError => '无法读取已保存的设置，数据未被更改。请解锁设备后重试。';

  @override
  String get startupSaveError => '保存失败，请在此页面重试。';

  @override
  String get termsDraftNotice => '这是开发用临时文件。正式版本发布时会重新征求您的同意。';

  @override
  String get termsLoadError => '无法加载文件。在能够查看全文之前，无法进行同意操作。';

  @override
  String get termsDeclined => '由于尚未同意，应用使用未开始。请关闭应用。';

  @override
  String get initialSettingsNameError =>
      '去除前后空格后，请输入1至32个Unicode字符。不能包含换行或控制字符。';

  @override
  String get initialSettingsEntitlementUnknown =>
      '无法确认使用权限。您可以将日语或英语的日常会话保存为本地设置。付费选项需确认权限后才能选择。您的套餐未被更改。';

  @override
  String get initialSettingsChecking => '正在确认使用权限…';

  @override
  String get initialSettingsSelectionUnavailable =>
      '此选项需要确认相应权限。请重新选择可用的语言和会话模式。';

  @override
  String get homeUnavailable => '此功能暂不可用。此开发版尚未提供 AI 聊天、通话和购买。';

  @override
  String get appTitle => 'HaloLang';

  @override
  String get homeGreeting => '与AI聊天，练习外语';

  @override
  String get mockPreview => '界面预览 · 不联网、不保存';

  @override
  String get mockPreviewLanguage => '预览显示语言';

  @override
  String get mockScreenList => '页面列表';

  @override
  String get mockNoAction => '这是界面预览。不会发送、保存、购买或删除数据，也不会使用设备功能。';

  @override
  String get mockBack => '返回';

  @override
  String get mockHome => '首页';

  @override
  String get mockChat => '聊天';

  @override
  String get mockCalls => '通话';

  @override
  String get calendarTitle => '学习日历';

  @override
  String get calendarNavigationLabel => '日历';

  @override
  String get calendarPreviousMonth => '上个月';

  @override
  String get calendarNextMonth => '下个月';

  @override
  String get calendarChatHeading => '聊天';

  @override
  String get calendarCallHeading => '通话';

  @override
  String get calendarNoFeedback => '这一天还没有反馈。';

  @override
  String get calendarGenerateChatFeedback => '更新聊天反馈';

  @override
  String get calendarChatFeedbackConsent =>
      '当天发送并保存在此设备上的近期聊天消息会发送给 OpenAI 以生成反馈。结果保存在此设备上，可在此页面删除。';

  @override
  String get calendarDeleteFeedback => '删除当天反馈';

  @override
  String get calendarDeleteFeedbackConfirmation => '仅删除当天的反馈结果，不会删除对话记录。';

  @override
  String get calendarUnavailable => '无法加载日历反馈。';

  @override
  String get calendarCallFeedbackFailed => '无法保存通话反馈。请在通话页面重试。';

  @override
  String get callFeedbackInsufficient => '本次通话的发言不足，无法生成反馈。';

  @override
  String get mockSettings => '设置';

  @override
  String get mockSplash => '启动页';

  @override
  String get mockWelcome => '欢迎！';

  @override
  String get mockHomeDescription => '通过聊天或通话，\n开始练习对话吧。';

  @override
  String get mockHomeSettingsNote => '将根据所选语言和对话模式开始。';

  @override
  String get mockStartChat => '开始聊天';

  @override
  String get mockStartCall => '开始通话';

  @override
  String get mockChatDescription => '通过消息\n轻松练习对话';

  @override
  String get mockCallDescription => '通过语音\n练习真实对话';

  @override
  String get mockJapanese => '日本語';

  @override
  String get mockEnglish => 'English';

  @override
  String get mockChinese => '中文';

  @override
  String get mockKorean => '한국어';

  @override
  String get mockDaily => '日常对话';

  @override
  String get mockBusiness => '商务对话';

  @override
  String get mockAll => '全部';

  @override
  String get mockTutorial => '使用指南';

  @override
  String mockTutorialTitle(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': '和AI轻松地\n用外语聊天',
      'two': '先从一条\n轻松的消息开始。',
      'three': '用四种语言\n享受对话',
      'other': '现在还不太会说，\n也没关系。',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBody(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': '你的对话伙伴是AI。\n随时随地，轻松享受聊天。',
      'two': '如果直接开口有些紧张，\n不妨先从文字聊天开始。',
      'three': '从日常生活到商务场景。\n用你喜欢的语言，自在表达。',
      'other': '按自己的节奏，一步一步来。\n在HaloLang开始第一次对话吧。',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialConcern(String concern) {
    String _temp0 = intl.Intl.selectLogic(concern, {
      'mistakes': '说错了怎么办……',
      'other': '想不出怎么说怎么办……',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBenefit(String benefit) {
    String _temp0 = intl.Intl.selectLogic(benefit, {
      'anytime': '随时轻松聊天',
      'pace': '按自己的节奏享受对话',
      'other': '一点点建立开口的自信',
    });
    return '$_temp0';
  }

  @override
  String mockPagePosition(int page, int total) {
    return '第$page页，共$total页';
  }

  @override
  String get mockGetStarted => '立即开始';

  @override
  String get mockLegalTitle => '使用条款与隐私政策';

  @override
  String get mockTerms => '使用条款';

  @override
  String get mockPrivacy => '隐私政策';

  @override
  String get mockDocumentNotice => '仅供布局确认。不是正式法律文件或经营者信息。';

  @override
  String get mockTermsBody =>
      '1. 关于服务\nHaloLang提供与AI的文字和语音对话。\n\n2. 使用须知\nAI的回答可能不准确。请勿分享个人信息或机密信息。\n\n3. 付费方案\n购买与取消订阅遵循各应用商店的流程。\n\n此预览不保存同意记录。正式条款将在发布前确认。';

  @override
  String get mockPrivacyBody =>
      '仅处理必要的对话和设置数据。正式的存储、保留期限及外部AI处理政策将在发布前确认。\n\n此界面预览不会向外部发送输入内容，也不会在设备上永久保存。';

  @override
  String get mockAgree => '同意并继续';

  @override
  String get mockDisagree => '不同意';

  @override
  String get mockInitialSettings => '初始设置';

  @override
  String get mockInitialDescription => '设置昵称和语言，\n开始适合你的对话。';

  @override
  String get mockProfile => '个人资料设置';

  @override
  String get mockName => '昵称';

  @override
  String get mockNameHint => '请输入昵称';

  @override
  String get mockSampleName => 'Emma';

  @override
  String get mockLanguage => '语言';

  @override
  String get mockLanguageHint => '选择想练习的语言。这不会改变应用的显示语言。';

  @override
  String get mockOccupation => '职业';

  @override
  String get mockOccupationStudent => '学生';

  @override
  String get mockOccupationEmployee => '职员';

  @override
  String get mockOccupationSelfEmployed => '自由职业';

  @override
  String get mockOccupationHomemaker => '家庭主妇/主夫';

  @override
  String get mockOccupationOther => '其他';

  @override
  String get mockMode => '对话模式';

  @override
  String get mockModeHint => '选择主要想练习的对话场景。';

  @override
  String get mockSelectionNotice => '选择仅用于预览界面。不会检查使用权限或保存设置。';

  @override
  String get mockCompleteSetup => '完成设置并开始';

  @override
  String get mockSave => '保存';

  @override
  String get mockPhoto => '更改头像';

  @override
  String get mockAI => 'AI';

  @override
  String get mockMaleVoice => '男性声音';

  @override
  String get mockFemaleVoice => '女性声音';

  @override
  String get mockVoiceDescription => '使用所选语言与AI交流。';

  @override
  String get mockRandomCall => '随机通话';

  @override
  String get mockRandomDescription => '立即与推荐的声音伙伴通话';

  @override
  String get mockNewChat => '新建聊天';

  @override
  String get mockToday => '今天';

  @override
  String get mockYesterday => '昨天';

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
      'greeting': '你好！今天过得怎么样？',
      'reply': '你好！我今天去了咖啡馆。',
      'question': '听起来不错。你点了什么？',
      'answer': '一杯拿铁和一块芝士蛋糕！',
      'other': '真不错！在咖啡馆度过时光很放松呢。',
    });
    return '$_temp0';
  }

  @override
  String get mockMessageHint => '输入消息...';

  @override
  String get mockEmoji => '使用键盘输入表情';

  @override
  String get mockSend => '发送';

  @override
  String get mockMore => '更多';

  @override
  String get mockDeleteConversation => '删除此对话';

  @override
  String get chatDeleteConfirmation => '将删除此对话及消息，并删除所有日期的聊天和通话每日回顾，包括其他对话的回顾。';

  @override
  String get chatDeleteFailed => '未能完成删除。请重新打开应用检查，如果对话仍在，请再次删除。';

  @override
  String get chatDataSharingTitle => '关于分享聊天内容';

  @override
  String get chatDataSharingDetail =>
      '为了生成 AI 回复，HaloLang 会通过其服务器将你输入的消息和近期聊天内容发送给 OpenAI。你的同意会保存在此设备上；如果告知内容发生重大变化，我们会再次征求同意。';

  @override
  String get chatDataSharingAccept => '同意并发送';

  @override
  String get chatPaidPlanRequired => '在此聊天中发送消息需要标准或高级套餐。你仍然可以查看聊天记录。';

  @override
  String get mockFeedback => '对话回顾';

  @override
  String get mockReviewConversation => '回顾本次对话';

  @override
  String get videoCallTitle => '通话';

  @override
  String get videoCallEnded => '通话已结束';

  @override
  String get videoCallReturn => '返回';

  @override
  String get videoCallCancel => '取消';

  @override
  String get videoCallStart => '开始通话';

  @override
  String get videoCallConnecting => '正在连接…';

  @override
  String get videoCallConnected => '通话中';

  @override
  String get videoCallEnd => '结束通话';

  @override
  String get videoCallEndQuestion => '要结束通话吗？';

  @override
  String get videoCallContinue => '继续';

  @override
  String get videoCallMicMute => '麦克风静音';

  @override
  String get videoCallSendTurnAndMute => '发送本轮发言并静音';

  @override
  String get videoCallMicUnmute => '取消麦克风静音';

  @override
  String get videoCallSpeakerOn => '扬声器';

  @override
  String get videoCallSpeakerOff => '听筒';

  @override
  String get videoCallMicrophoneRationale => '语音对话需要使用麦克风。';

  @override
  String get videoCallRealtimeNotice =>
      '音频会直接发送至 OpenAI Realtime API。安全检查与通话同时进行，因此问题被检测到之前，AI 音频可能已经播放。检测到问题时将停止通话。';

  @override
  String get videoCallQwenValidationNotice =>
      '这是验证用通话。麦克风开启时，音频会经由 PC 上的验证中继发送至 Alibaba Cloud Model Studio（Qwen Realtime，新加坡），并自动检测发言结束。静音会停止发送音频。系统使用 OpenAI Moderation 检查 Qwen 的输入转写，仅在检查通过后生成回复。AI 回复文本也会在播放前接受检查，之后才播放完整回复音频。HaloLang 中继不保存音频和对话内容（各服务的处理遵循其各自条款）。你的同意会保存在此设备上；如果重要内容发生变化，我们会再次征求同意。';

  @override
  String get videoCallClosedTestNotice =>
      '这是封闭测试通话。麦克风开启时，音频经 HaloLang 中继发送至 Alibaba Cloud Model Studio（Qwen Realtime，新加坡）。OpenAI Moderation 检查输入转写和 AI 回复文本，仅播放通过检查的回复。静音会停止发送音频。同意记录和通话历史保存在本设备上。';

  @override
  String get videoCallOnDeviceNotice =>
      '语音在设备上识别和合成，不会向外发送。识别出的文本会通过 HaloLang 服务器发送至 OpenAI，以进行安全检查和生成回复。对话记录自最后更新起保留90天，可在设置中删除。你的同意会保存在此设备上；如果告知内容发生重大变化，我们会再次征求同意。';

  @override
  String get videoCallConsentAgree => '同意并开始通话';

  @override
  String get videoCallTranslationUnavailable => '目前无法使用翻译。';

  @override
  String get videoCallMonthlyCostLimit => '已达到本月通话额度。下个月初（UTC）可继续使用。';

  @override
  String get videoCallConnectionFailure => '无法连接通话。请检查网络后重试。';

  @override
  String get videoCallAuthorizationFailure => '当前无法使用通话，请检查使用权限。';

  @override
  String get videoCallFeaturePaused => '通话功能当前已暂停，请稍后再试。';

  @override
  String get videoCallUsageLimit => '已达到通话使用上限，请稍后再试。';

  @override
  String get videoCallCapacityBusy => '当前通话较为繁忙，请稍后重试。';

  @override
  String get videoCallUnavailable => '通话服务暂时不可用。';

  @override
  String get videoCallAudioFailure => '无法启动音频，请检查麦克风和扬声器设置。';

  @override
  String get videoCallPermissionFailure => '需要麦克风权限才能开始通话。';

  @override
  String get videoCallPermissionPermanentlyDenied => '麦克风权限未获允许，请在设备设置中允许使用。';

  @override
  String get videoCallOpenSettings => '打开设备设置';

  @override
  String get videoCallSessionExpired => '通话会话已过期，通话已结束。';

  @override
  String get videoCallSettingsFailure => '无法打开设置，请在设备设置中允许使用麦克风。';

  @override
  String get videoCallStopUnconfirmed => '无法确认通话已断开。';

  @override
  String get videoCallSafetyBlocked => '检测到安全问题后，通话已结束。';

  @override
  String get videoCallWaiting => '正在等待 AI 回复…';

  @override
  String get videoCallNoTranscript => '暂无字幕。';

  @override
  String get videoCallYou => '你';

  @override
  String get videoCallAssistant => 'AI';

  @override
  String get mockEndCallQuestion => '结束通话吗？';

  @override
  String get mockEndCall => '结束';

  @override
  String get mockContinue => '继续';

  @override
  String get mockCallTime => '03:24';

  @override
  String get mockCallPreview => '显示示例 · 未连接、未录音';

  @override
  String get mockCallOriginal => '周末你喜欢做什么？';

  @override
  String get mockCallTranslation => '周末你喜欢做什么？';

  @override
  String get mockSubtitles => '字幕';

  @override
  String get mockTranslation => '翻译';

  @override
  String get mockUnmute => '取消静音';

  @override
  String get mockMute => '静音';

  @override
  String get mockSpeaker => '扬声器';

  @override
  String get mockCallSettings => '通话与回顾';

  @override
  String get mockCallFeedback => '通话结束后回顾';

  @override
  String get mockDataManagement => '数据管理';

  @override
  String get mockDeleteHistory => '删除所有聊天记录';

  @override
  String get mockResetProfile => '重置个人资料';

  @override
  String get mockDeleteAccount => '删除服务器账户';

  @override
  String get mockLogin => '登录';

  @override
  String get accountTitle => '账号';

  @override
  String get accountDeletionLiveDetail =>
      '这将删除你的服务器账号、聊天上下文及相关数据。请求受理后将无法使用服务器功能，但此设备上的个人资料和设置会保留。';

  @override
  String get accountDeletionConfirm => '我确认删除账号及服务器数据';

  @override
  String get accountDeletionPending => '删除请求已受理，处理可能需要几分钟。';

  @override
  String get accountDeletionRetrying => '服务器正在重试删除。请稍后查看进度。';

  @override
  String get accountDeletionCompleted => '服务器账号及相关数据已删除。';

  @override
  String get accountDeletionUnknown => '无法在此设备上确认删除请求。';

  @override
  String get accountDeletionCheck => '查看删除进度';

  @override
  String get accountDeletionClearReceipt => '清除此设备上的受理记录';

  @override
  String get accountDeletionRecentLogin => '要删除账号，请在账号页面退出后重新登录。';

  @override
  String get accountDeletionCleanupFailed => '删除请求已受理，但无法清除此设备的登录信息。请再次查看删除进度。';

  @override
  String get accountDeletionOperationFailed => '无法确认删除进度。请稍后重试。';

  @override
  String get aiReportTitle => '举报回复';

  @override
  String get aiReportDetail => '选择原因后会提交举报。只会发送回复标识和原因，不会发送对话内容。';

  @override
  String get aiReportHarmful => '危险或有害内容';

  @override
  String get aiReportSexual => '色情内容';

  @override
  String get aiReportHate => '歧视或骚扰';

  @override
  String get aiReportOther => '其他';

  @override
  String get aiReportAccepted => '举报已受理。';

  @override
  String get aiReportExpired => '此回复已无法举报。';

  @override
  String get aiReportFailed => '无法提交举报，请重试。';

  @override
  String get accountLoginDetail => '请在浏览器中登录 HaloLang 以使用聊天功能。';

  @override
  String get accountEmail => '电子邮箱';

  @override
  String get accountPassword => '密码';

  @override
  String get accountNewPassword => '新密码';

  @override
  String get accountVerificationCode => '验证码';

  @override
  String get accountAuthenticatorSetup => '请在身份验证器应用中输入此密钥。';

  @override
  String get accountSmsMfa => '短信';

  @override
  String get accountEmailMfa => '电子邮件';

  @override
  String get accountAuthenticatorMfa => '身份验证器';

  @override
  String get accountContinue => '继续';

  @override
  String get accountBackToLogin => '返回登录';

  @override
  String get accountPasswordResetComplete => '密码已更改，请登录。';

  @override
  String get accountSendResetCode => '发送验证码';

  @override
  String get accountForgotPassword => '忘记密码？';

  @override
  String get accountLogoutDetail => '退出登录会清除此设备上显示的聊天记录，但不会删除服务器上保存的对话数据。';

  @override
  String get accountLogout => '退出登录';

  @override
  String get accountOperationFailed => '无法完成账号操作，请重试。';

  @override
  String get accountFieldsRequired => '请填写必填项。';

  @override
  String get accountSessionExpired => '登录已过期，请重新登录。';

  @override
  String get accountRevocationFailed => '已退出此设备，但未能撤销服务器端的会话。';

  @override
  String get chatServerDataSharingDetail =>
      '为了生成 AI 回复，HaloLang 会将你的消息和对话上下文发送给 OpenAI。HaloLang 会在服务器上限时保存近期对话上下文，以便生成后续回复。你的同意会保存在此设备上；如果告知内容发生重大变化，我们会再次征求同意。';

  @override
  String get chatServerDeleteConfirmation =>
      '从此设备和服务器删除此对话及消息，并删除所有日期的聊天和通话每日回顾，包括其他对话的回顾。';

  @override
  String get chatHistorySavedOnServer =>
      '已完成收发的消息保存在服务器上，不保存在此设备上。对话最后更新90天后将无法查看。';

  @override
  String get chatHistoryLoadError => '无法加载聊天记录。';

  @override
  String get chatHistoryRefresh => '刷新聊天记录';

  @override
  String get settingDeleteServerHistoryDetail =>
      '删除此设备上的聊天，以及此账号在服务器上的所有聊天记录。个人资料、设置和购买记录不会更改。';

  @override
  String get settingServerHistoryDeleted => '已删除所有聊天记录。';

  @override
  String get settingHistoryDeleteFailed => '未能完成聊天记录删除，请重试。';

  @override
  String get settingHistoryDeleteSignIn => '请登录后删除服务器上的聊天记录。';

  @override
  String get mockRetention => '对话最后更新90天后，其服务器记录及相关反馈将无法查看，并在到期后删除。';

  @override
  String get mockLegalSection => '使用须知';

  @override
  String get mockSubscription => '订阅';

  @override
  String get mockFree => 'Free';

  @override
  String get mockStandard => '标准方案';

  @override
  String get mockPremium => '高级方案';

  @override
  String get mockFreeDescription => '轻松体验的基础方案。';

  @override
  String get mockStandardDescription => '使用四种语言进行日常和商务聊天。';

  @override
  String get mockPremiumDescription => '四种语言聊天及语音通话。';

  @override
  String get subscriptionChatConditions =>
      '所有套餐均须登录，不设聊天次数额度。短时间内请求过多可能会受到临时限制。';

  @override
  String get mockFreeFeatures => '仅支持日语和英语日常文字聊天。根据使用情况，免费聊天可能会受到临时限制。';

  @override
  String get mockStandardFeatures =>
      '使用日语、英语、简体中文和韩语进行日常及商务聊天，并使用高性能模型。仅限男性角色，不含语音通话。';

  @override
  String get mockPremiumFeatures =>
      '四种语言的日常及商务聊天和语音通话，每日最多30分钟、每月最多930分钟。可选择男性或女性角色。';

  @override
  String get mockStandardPrice => '¥1,480 / 月（示例）';

  @override
  String get mockPremiumPrice => '¥2,680 / 月（示例）';

  @override
  String get mockPriceNotice => '价格为拟议方案，无法在此示例页面购买。';

  @override
  String get mockRecommended => '推荐';

  @override
  String get mockViewDetails => '查看详情';

  @override
  String get mockPlanDetail => '方案详情';

  @override
  String get mockContractStatus => '订阅状态';

  @override
  String get mockContractUnverified => '未确认（此预览不获取订阅信息）';

  @override
  String get mockPurchase => '购买';

  @override
  String get subscriptionChangePlan => '更改为此方案';

  @override
  String get mockRestore => '恢复购买';

  @override
  String get mockRenewalNotice =>
      '订阅会自动续费。请在App Store或Google Play的订阅设置中停止续费。恢复购买不会恢复对话记录。';

  @override
  String get subscriptionManageInStore => '在商店管理订阅';

  @override
  String get subscriptionRequestRefund => '向商店申请退款';

  @override
  String subscriptionExternalDestination(String url) {
    return '跳转地址：$url';
  }

  @override
  String get subscriptionRefundNotice => '退款资格由购买商店根据适用法律和商店流程决定，不保证退款。';

  @override
  String get subscriptionDeletionNotice => '删除应用或设备数据不会取消订阅。';

  @override
  String get subscriptionStoreOpenFailed =>
      '无法打开页面。请复制上方显示的网址并在浏览器中打开，然后按照商店的说明停止续订或申请退款。';

  @override
  String get mockCommercialLaw => '特定商取引法相关信息';

  @override
  String mockLegalHeading(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '销售经营者',
      'representative': '负责人',
      'address': '地址',
      'contact': '联系方式',
      'price': '销售价格',
      'payment': '支付方式',
      'delivery': '服务提供时间',
      'cancellation': '取消订阅（停止自动续费）',
      'other': '退货与退款',
    });
    return '$_temp0';
  }

  @override
  String mockLegalBody(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '待确认（示例）',
      'representative': '待确认（示例）',
      'address': '待确认（示例）',
      'contact': '请使用设置中的联系我们。',
      'price': '请查看应用内的订阅页面。',
      'payment': 'Apple App Store及Google Play支付。',
      'delivery': '正式条件将在发布前确认。',
      'cancellation': '可在App Store或Google Play订阅设置中停止自动续费。',
      'other': '将在发布前根据各商店退款规则进行法律确认。',
    });
    return '$_temp0';
  }

  @override
  String get mockContact => '联系我们';

  @override
  String get mockCategory => '类别';

  @override
  String get mockSelect => '请选择';

  @override
  String mockContactCategory(String category) {
    String _temp0 = intl.Intl.selectLogic(category, {
      'bug': '故障报告',
      'purchase': '购买与订阅',
      'account': '账户与删除',
      'ai': '报告AI回答',
      'other': '其他',
    });
    return '$_temp0';
  }

  @override
  String get mockContactBody => '咨询内容';

  @override
  String get mockContactHint => '请输入咨询内容';

  @override
  String get mockReplyEmail => '回复邮箱（可选）';

  @override
  String get mockEmailHint => 'name@example.com';

  @override
  String get mockReplyHint => '未填写邮箱时无法单独回复。';

  @override
  String get mockContactSafety => '请勿填写密码、认证令牌、购买令牌或不必要的个人信息。不会自动发送聊天记录或设备信息。';

  @override
  String get contactAccepted => '已收到您的咨询。';

  @override
  String get subscriptionPending => '正在等待商店或服务器确认购买。';

  @override
  String get subscriptionCanceled => '购买已取消。';

  @override
  String get subscriptionVerified => '购买已验证。';

  @override
  String get subscriptionUnverified => '未能验证此账号的有效购买。';

  @override
  String subscriptionMonthlyPrice(String price) {
    return '$price／月';
  }

  @override
  String get subscriptionTrialNotice =>
      '符合条件的用户可享受3天免费试用。试用结束后将按显示的月费自动续订。资格由商店判定。';

  @override
  String get subscriptionRestoreWaiting => '正在等待商店返回恢复结果。';

  @override
  String get subscriptionSalesPaused => '付费方案尚未开售。已购买的方案仍可恢复。';

  @override
  String get feedbackConsent =>
      '此聊天中保存在此设备上的近期消息将发送给 OpenAI 进行分析。结果保存在此设备上，可以在此处删除，也可以随聊天删除。生成反馈有单独的每日额度，与聊天无关。';

  @override
  String get feedbackDeleteConfirmation => '删除此反馈，保留原聊天。';

  @override
  String get feedbackInformational => '此 AI 反馈仅针对本次对话，不评估您的整体语言水平。';

  @override
  String get feedbackInsufficient => '对话内容不足以生成反馈，请继续聊天后重试。';

  @override
  String get feedbackPlanRequired => '生成反馈需要标准版或更高套餐。';

  @override
  String get feedbackUnscored => '缺少评估依据';

  @override
  String feedbackPracticeHint(String hint) {
    String _temp0 = intl.Intl.selectLogic(hint, {
      'varyVocabulary': '试着用不同词语表达同一个意思。',
      'addReason': '试着补充一句简短的理由。',
      'shorterSentences': '试着把长句分成几个短句。',
      'checkGrammar': '检查主语和动词的搭配。',
      'other': '试着向对方提出一个后续问题。',
    });
    return '$_temp0';
  }

  @override
  String get feedbackStrength => '本次对话中观察到的优点';

  @override
  String get feedbackNextStep => '下一步可以尝试';

  @override
  String feedbackEvidenceMessage(int messageIndex) {
    return '依据：发言 $messageIndex';
  }

  @override
  String feedbackEvidenceCallMessage(int sessionIndex, int messageIndex) {
    return '第 $sessionIndex 次通话，发言 $messageIndex';
  }

  @override
  String get contactInvalid => '请检查输入内容。';

  @override
  String get contactFailed => '无法确认是否收到。已保留输入内容，您可以原样重试。';

  @override
  String get mockAccountRetention => '服务器同步将停止。设备上的对话和设置会保留。此预览不会提交删除请求。';

  @override
  String get mockAccountWarning =>
      '删除账户不会取消订阅，费用可能继续产生。请在App Store或Google Play中单独取消订阅以停止续费。删除后使用付费功能可能需要重新验证购买。';

  @override
  String get mockManageSubscription => '管理商店订阅';

  @override
  String get mockAccountAcknowledgement => '我理解订阅需要单独取消';

  @override
  String get mockFeedbackDate => '2026年11月20日 10:30（示例）';

  @override
  String get mockFeedbackNotice => 'AI参考信息的显示示例，不是对整体语言能力的评价。未进行实际对话分析。';

  @override
  String mockFeedbackAxis(String axis) {
    String _temp0 = intl.Intl.selectLogic(axis, {
      'vocabulary': '词汇',
      'structure': '句子结构',
      'clarity': '表达清晰度',
      'grammar': '语法运用',
      'other': '自然表达',
    });
    return '$_temp0';
  }

  @override
  String mockScore(int value) {
    return '$value / 5';
  }

  @override
  String get mockFeedbackSummary => '你能用简短清晰的句子表达日常话题中的想法。';

  @override
  String get mockHints => '下次对话的小建议';

  @override
  String get mockFeedbackHints => '• 补充一个简短的理由，让对话更丰富。\n\n• 试着向对方提问。';

  @override
  String get mockDeleteFeedback => '删除此回顾';

  @override
  String get mockErrorTitle => '无法连接';

  @override
  String get mockErrorBody => '请检查网络连接，\n然后重试。';

  @override
  String get mockRetry => '重试';

  @override
  String get chatEmpty => '发送消息，开始对话。';

  @override
  String get chatInputHint => '输入消息...';

  @override
  String get chatSend => '发送消息';

  @override
  String get chatRetry => '重试';

  @override
  String get chatSending => '正在发送';

  @override
  String get chatStreaming => '正在生成回复...';

  @override
  String get chatTypingIndicator => '...';

  @override
  String get chatMessageFailed => '消息发送失败';

  @override
  String get chatInterrupted => '回复已中断';

  @override
  String get chatMessageTooLong => '消息不能超过 2,000 个字符。';

  @override
  String get chatUnavailable => '聊天服务暂不可用。请检查服务配置后重试。';

  @override
  String get chatInvalidInput => '请检查消息后重试。';

  @override
  String get chatSafetyBlocked => '出于安全原因，无法显示此回复。请尝试发送其他内容。';

  @override
  String get chatAuthenticationFailed => '无法验证会话，请重试。';

  @override
  String get chatAppCheckFailed => '应用验证失败。请重新启动应用后重试。';

  @override
  String get chatRateLimited => '请求过于频繁，请稍后重试。';

  @override
  String get chatQuotaExceeded => '已达到使用上限。';

  @override
  String get chatFreeMonthlyBudget => '此账户已达到本月免费聊天额度。下个月月初（UTC）可恢复使用。';

  @override
  String get chatRequestConflict => '另一个回复正在处理中，请重试。';

  @override
  String get chatTimedOut => '回复超时，请重试。';

  @override
  String get chatServiceUnavailable => '服务暂时不可用，请稍后重试。';

  @override
  String get chatNetworkError => '连接失败。请检查网络后重试。';

  @override
  String get chatUnknownError => '发生错误，请重试。';

  @override
  String chatRetryAt(String time) {
    return '$time后可重试。';
  }

  @override
  String get chatProfileLoadError => '无法加载学习设置。';

  @override
  String get chatListEmpty => '还没有对话。开始新聊天吧。';

  @override
  String get chatListNoMatches => '没有符合此筛选条件的对话。';

  @override
  String get chatListNoMessages => '暂无消息';

  @override
  String get chatConversationUnavailable => '无法从聊天记录打开此对话。';

  @override
  String get chatNotSaved => '对话仅在应用运行期间保留，不会保存到设备。关闭应用后将会消失。';

  @override
  String get occupationSelectNotice => '选填。仅在付费套餐的商务会话中练习职业场景时，才会将职业类型发送到服务器。';

  @override
  String get chatScenarioPick => '选择场景';

  @override
  String get chatScenarioPickerTitle => '要练习的工作场景';

  @override
  String get chatScenarioRandom => '随机选择';

  @override
  String get chatScenarioNone => '普通对话';

  @override
  String chatScenarioCounterpart(String role) {
    return '对方角色：$role';
  }

  @override
  String chatScenarioGoal(String goal) {
    return '目标：$goal';
  }

  @override
  String get chatScenarioDisclaimer => 'AI 扮演的是虚构角色，不提供专业建议。';

  @override
  String get chatScenarioNoticeTitle => '关于工作场景练习';

  @override
  String get chatScenarioNoticeDetail =>
      '此会话将在与你职业相符的虚构工作场景中练习。请勿输入真实客户或同事的信息、公司机密或个人信息，请改用虚构内容。AI 不提供专业判断或建议。练习过的场景和词汇使用情况会保存为学习记录，可随时在设置中删除。';

  @override
  String get chatScenarioNoticeAccept => '我已确认';

  @override
  String get settingLearningRecords => '学习记录';

  @override
  String get learningRecordsTitle => '学习记录';

  @override
  String get learningRecordsDescription =>
      '记录在 Standard / Premium 的职业场景聊天中练习过的场景、词汇和反馈提示次数。Free 套餐不会新增记录，但可以查看和删除已有记录。不保存会话正文。记录自最后一次使用起180天后自动删除。删除聊天记录不会删除学习记录，请在此处删除。';

  @override
  String get learningRecordsEmpty => '还没有学习记录。在商务会话中选择职业场景练习后，会记录在这里。';

  @override
  String get learningRecordsLoadFailed => '无法加载学习记录。';

  @override
  String get learningRecordsRetry => '重试';

  @override
  String learningRecordsPracticedScenes(int count, int total) {
    return '练习过的场景 $count / $total';
  }

  @override
  String get learningRecordsHints => '反馈提示';

  @override
  String learningRecordsHintCount(int count) {
    return '$count 次';
  }

  @override
  String learningRecordsLastUsed(String date) {
    return '最后使用：$date';
  }

  @override
  String get learningRecordsNone => '暂无';

  @override
  String get learningRecordsCatalogUnavailable => '无法加载场景和词汇的名称。';

  @override
  String get learningRecordsDelete => '删除此记录';

  @override
  String get learningRecordsDeleteAll => '全部删除';

  @override
  String get learningRecordsDeleteTitle => '要删除此学习记录吗？';

  @override
  String learningRecordsDeleteDetail(String target) {
    return '将删除“$target”的学习记录。聊天记录不会被删除。';
  }

  @override
  String get learningRecordsDeleteConfirm => '删除';

  @override
  String get learningRecordsDeleteFailed => '无法删除。请稍后再试。';

  @override
  String get chatScenarioNotAvailable => '你的套餐无法使用此场景。请确认套餐，或以普通对话继续。';

  @override
  String learningRecordsRecordTarget(String occupation, String language) {
    return '$occupation · $language';
  }

  @override
  String get learningRecordsVocabulary => '词汇';

  @override
  String get learningRecordsVocabularyUsed => '已使用';

  @override
  String get learningRecordsVocabularyPresented => '已出现・未使用';

  @override
  String get learningRecordsDeleteAllTitle => '要删除所有学习记录吗？';

  @override
  String get learningRecordsDeleteAllDetail => '此操作无法撤销。聊天记录不会被删除。';

  @override
  String get learningRecordsDeleted => '已删除学习记录。';

  @override
  String get learningRecordsRateLimited => '操作过于频繁。请稍等片刻后再试。';

  @override
  String get occupationNotSelected => '不选择';

  @override
  String get externalAiConsentTitle => '关于外部 AI 处理';

  @override
  String get externalAiConsentDraftNotice => '这是开发用的暂定文件。正式版发布时将再次确认您的同意。';

  @override
  String get externalAiConsentIntro =>
      'HaloLang 的 AI 对话功能会将您输入的内容发送到外部 AI 服务进行处理。HaloLang 不会将发送的内容用于训练或质量改进。外部 AI 服务如何处理这些内容，请查看隐私政策。';

  @override
  String get externalAiConsentSessionNotice => '即使您已同意，应用重新启动时也会再次确认您的同意。';

  @override
  String get externalAiConsentChatTitle => '聊天';

  @override
  String get externalAiConsentChatBody =>
      '聊天内容和对话上下文会经由我们的服务器临时发送给 OpenAI，用于安全检查和生成回复。';

  @override
  String get externalAiConsentCallTitle => '语音通话（提供时）';

  @override
  String get externalAiConsentCallBody =>
      '麦克风音频会经由 AWS 上的中继发送给 Qwen Realtime，用于语音识别、生成回复和语音合成。转写文本和 AI 回复由 OpenAI 进行安全检查。不会发送摄像头画面。';

  @override
  String get externalAiConsentFeedbackTitle => '对话回顾';

  @override
  String get externalAiConsentFeedbackBody =>
      '生成回顾时，会将对话文本经由我们的服务器临时发送给 OpenAI，用于安全检查和生成回顾。';

  @override
  String get externalAiConsentHandlingTitle => '保存与保留';

  @override
  String get externalAiConsentHandlingBody =>
      '我们不会在服务器上将对话内容保存为记录。外部 AI 服务可能会为监控滥用等目的在一定期间内保留数据。详情请查看隐私政策。';

  @override
  String get externalAiConsentDeclineTitle => '如果不同意';

  @override
  String get externalAiConsentDeclineBody =>
      '即使不同意也可以使用本应用，但无法使用聊天、语音通话、回顾等使用 AI 的功能。开始使用这些功能时，可以重新表示同意。';

  @override
  String get externalAiConsentAccept => '同意';

  @override
  String get externalAiConsentDecline => '不同意并继续';

  @override
  String get externalAiConsentClose => '不同意并返回';

  @override
  String get externalAiConsentSaveFailed => '无法保存您的回答。请重试。';

  @override
  String get externalAiConsentOpen => '查看外部 AI 处理说明';

  @override
  String get settingExternalAiConsent => '外部 AI 处理同意';

  @override
  String get externalAiConsentSettingsTitle => '外部 AI 处理同意';

  @override
  String get externalAiConsentSettingsDescription =>
      '您可以在此查看或撤回对外部 AI 处理的同意。撤回后，聊天、通话和回顾等功能将停止今后的外部 AI 请求。已发送的内容可能无法收回。设备上的聊天记录和回顾结果会保留，直到您删除或达到保存期限。';

  @override
  String get externalAiConsentStatusHeading => '当前同意状态';

  @override
  String get externalAiConsentStatusAccepted => '已同意';

  @override
  String get externalAiConsentStatusDeclined => '未同意';

  @override
  String get externalAiConsentStatusNotAnswered => '尚未回答';

  @override
  String get externalAiConsentStatusReconsentRequired => '请重新确认您对外部 AI 处理的同意。';

  @override
  String get externalAiConsentSettingsLoadFailed =>
      '无法确认同意状态。请重试。无法确认状态时，不会允许向外部 AI 发送数据。';

  @override
  String get externalAiConsentSettingsRetry => '重新确认状态';

  @override
  String get externalAiConsentWithdraw => '撤回外部 AI 处理同意';

  @override
  String get externalAiConsentWithdrawn => '已撤回同意。今后将停止向外部 AI 发送数据。';

  @override
  String get chatExternalAiConsentRequired => '要使用聊天，需要同意由外部 AI 进行处理。';

  @override
  String get videoCallExternalAiConsentRequired => '要使用通话，需要同意由外部 AI 进行处理。';
}

/// The translations for Chinese, using the Han script (`zh_Hans`).
class AppLocalizationsZhHans extends AppLocalizationsZh {
  AppLocalizationsZhHans() : super('zh_Hans');

  @override
  String get supportEmailInstructions =>
      '如需帮助或咨询个人信息请求流程，请用日语联系以下邮箱。请勿发送对话内容、音频、购买凭证、请求代码、设备 ID、密码或认证凭据。仅发送邮件无法完成身份验证或数据删除。';

  @override
  String get privacyRequestTitle => '咨询与个人信息请求';

  @override
  String get privacyRequestInstructions =>
      '请通过外部表单联系我们。表单、说明和回复仅提供日语。个人信息请求无需代码也可提交。如需核对本设备的服务器记录，请先生成代码并提交表单，再在本设备上确认。';

  @override
  String get privacyRequestOpenForm => '打开联系表单';

  @override
  String get privacyRequestIssueCode => '生成请求代码';

  @override
  String get privacyRequestCodeInstructions =>
      '代码仅在此时显示。请在表单中输入，然后在本设备上确认受理编号和代码。';

  @override
  String get privacyRequestCaseNumber => '受理编号';

  @override
  String get privacyRequestCode => '请求代码';

  @override
  String get privacyRequestConfirm => '在本设备上确认';

  @override
  String get privacyRequestConfirmed => '设备确认已完成，请求处理尚未完成。';

  @override
  String get privacyRequestInvalid => '请检查受理编号和请求代码。';

  @override
  String get privacyRequestAuthentication => '无法验证设备，请稍后重试。';

  @override
  String get privacyRequestRateLimited => '代码生成次数已达上限，请稍后重试。';

  @override
  String get privacyRequestConflict => '请求发生冲突，请检查输入内容。';

  @override
  String get privacyRequestUnavailable => '暂时无法使用，请稍后重试。';

  @override
  String get occupationOfficeWorker => '公司职员（行政・销售助理）';

  @override
  String get occupationSales => '销售';

  @override
  String get occupationSoftwareEngineer => '软件工程师';

  @override
  String get occupationHospitality => '酒店・接待服务';

  @override
  String get occupationRetail => '零售人员';

  @override
  String get occupationFoodService => '餐饮服务人员';

  @override
  String get occupationNurseCaregiver => '护理・照护人员';

  @override
  String get occupationStudentJobSeeker => '学生・求职者';

  @override
  String get occupationManager => '管理人员';

  @override
  String get occupationMarketing => '市场营销・公关';

  @override
  String get occupationCustomerSupport => '客户支持';

  @override
  String get occupationDesigner => '设计师';

  @override
  String get occupationTeacher => '教师・讲师';

  @override
  String get occupationLogistics => '物流・贸易';

  @override
  String get occupationTourismGuide => '导游・旅游业';

  @override
  String get occupationResearcher => '研究人员';

  @override
  String get occupationGovernmentPublicService => '政府机关・公务员（包括外交官及海外任职）';

  @override
  String get occupationNone => '以上均不适用';

  @override
  String get legalReleaseUnavailable => '使用条款和隐私政策尚未获批，此版本的 HaloLang 暂不可使用。';

  @override
  String get callListVoiceExamples => '声音类型示例（尚未确认是否可用）';

  @override
  String get callListProfileError => '无法加载个人资料。请检查设置或重试。';

  @override
  String get callListEntitlementError => '无法确认使用权限，不能开始通话。请重试。';

  @override
  String get callListPremiumRequired => '标准套餐和高级套餐均包含商务会话。';

  @override
  String get callListFreeRestriction => '通话仅限高级套餐使用。';

  @override
  String get callListAvailabilityUnavailable => '无法确认声音是否可用，暂时无法开始通话。';

  @override
  String get callListOpenSettings => '查看个人资料设置';

  @override
  String get settingPreviewNotice => '仅供界面预览，暂不可发送或删除。';

  @override
  String get settingNotSet => '未设置';

  @override
  String get settingPersonalDetailsNotice =>
      '职业为选填，并保存在此设备上。仅在使用职业场景时才会将职业类型发送到服务器。';

  @override
  String get settingCallFeaturesUnavailable => '可设置通话字幕、翻译和通话后的反馈。';

  @override
  String get settingFeedbackExplanation =>
      '启用后，无论字幕是否开启，通话期间都会在设备内存中临时保留您已确认的发言文本。通话结束后会将其发送至 OpenAI 生成反馈，仅将结果保存在设备上。用于分析的发言文本不会保存。关闭时会丢弃临时分析输入。您可在历史记录中删除结果。';

  @override
  String get settingFeedbackEnable => '开启设置';

  @override
  String get settingDeleteHistoryDetail => '删除此设备上的所有会话、消息和反馈。个人资料和购买状态将保留。';

  @override
  String get settingDeleteSessionHistoryDetail =>
      '删除本次应用运行期间保留的所有聊天和消息。个人资料、设置和购买状态不会更改。';

  @override
  String get settingDeleteHistoryConfirm => '删除';

  @override
  String get settingSessionHistoryDeleted => '已删除本次应用运行期间的所有聊天记录。';

  @override
  String get settingResetProfileDetail => '重置显示名称、图片、学习语言和会话模式。会话记录和商店订阅将保留。';

  @override
  String get settingAccountRetention => '停止服务器同步。设备上的会话记录和设置将保留。';

  @override
  String get settingPhotoCamera => '拍摄照片';

  @override
  String get settingPhotoLibrary => '选择照片';

  @override
  String get settingPhotoRemove => '删除照片';

  @override
  String get settingPhotoError =>
      '无法加载图片。请选择不超过 10 MiB 和 1600 万像素的 JPEG 或 PNG。';

  @override
  String get settingPhotoAccessError => '无法选择图片。请检查设备权限设置和可用存储空间。';

  @override
  String get settingCameraExplanation => '使用相机拍摄个人资料照片。';

  @override
  String get settingUnavailable => '此功能暂不可用。';

  @override
  String get settingDiscardChanges => '放弃尚未保存的更改吗？';

  @override
  String get settingDiscard => '放弃';

  @override
  String get startupSaving => '正在保存…';

  @override
  String get startupRetry => '重试';

  @override
  String get startupClose => '关闭';

  @override
  String get startupLoadError => '无法读取已保存的设置，数据未被更改。请解锁设备后重试。';

  @override
  String get startupSaveError => '保存失败，请在此页面重试。';

  @override
  String get termsDraftNotice => '这是开发用临时文件。正式版本发布时会重新征求您的同意。';

  @override
  String get termsLoadError => '无法加载文件。在能够查看全文之前，无法进行同意操作。';

  @override
  String get termsDeclined => '由于尚未同意，应用使用未开始。请关闭应用。';

  @override
  String get initialSettingsNameError =>
      '去除前后空格后，请输入1至32个Unicode字符。不能包含换行或控制字符。';

  @override
  String get initialSettingsEntitlementUnknown =>
      '无法确认使用权限。您可以将日语或英语的日常会话保存为本地设置。付费选项需确认权限后才能选择。您的套餐未被更改。';

  @override
  String get initialSettingsChecking => '正在确认使用权限…';

  @override
  String get initialSettingsSelectionUnavailable =>
      '此选项需要确认相应权限。请重新选择可用的语言和会话模式。';

  @override
  String get homeUnavailable => '此功能暂不可用。此开发版尚未提供 AI 聊天、通话和购买。';

  @override
  String get appTitle => 'HaloLang';

  @override
  String get homeGreeting => '与AI聊天，练习外语';

  @override
  String get mockPreview => '界面预览 · 不联网、不保存';

  @override
  String get mockPreviewLanguage => '预览显示语言';

  @override
  String get mockScreenList => '页面列表';

  @override
  String get mockNoAction => '这是界面预览。不会发送、保存、购买或删除数据，也不会使用设备功能。';

  @override
  String get mockBack => '返回';

  @override
  String get mockHome => '首页';

  @override
  String get mockChat => '聊天';

  @override
  String get mockCalls => '通话';

  @override
  String get calendarTitle => '学习日历';

  @override
  String get calendarNavigationLabel => '日历';

  @override
  String get calendarPreviousMonth => '上个月';

  @override
  String get calendarNextMonth => '下个月';

  @override
  String get calendarChatHeading => '聊天';

  @override
  String get calendarCallHeading => '通话';

  @override
  String get calendarNoFeedback => '这一天还没有反馈。';

  @override
  String get calendarGenerateChatFeedback => '更新聊天反馈';

  @override
  String get calendarChatFeedbackConsent =>
      '当天发送并保存在此设备上的近期聊天消息会发送给 OpenAI 以生成反馈。结果保存在此设备上，可在此页面删除。';

  @override
  String get calendarDeleteFeedback => '删除当天反馈';

  @override
  String get calendarDeleteFeedbackConfirmation => '仅删除当天的反馈结果，不会删除对话记录。';

  @override
  String get calendarUnavailable => '无法加载日历反馈。';

  @override
  String get calendarCallFeedbackFailed => '无法保存通话反馈。请在通话页面重试。';

  @override
  String get callFeedbackInsufficient => '本次通话的发言不足，无法生成反馈。';

  @override
  String get mockSettings => '设置';

  @override
  String get mockSplash => '启动页';

  @override
  String get mockWelcome => '欢迎！';

  @override
  String get mockHomeDescription => '通过聊天或通话，\n开始练习对话吧。';

  @override
  String get mockHomeSettingsNote => '将根据所选语言和对话模式开始。';

  @override
  String get mockStartChat => '开始聊天';

  @override
  String get mockStartCall => '开始通话';

  @override
  String get mockChatDescription => '通过消息\n轻松练习对话';

  @override
  String get mockCallDescription => '通过语音\n练习真实对话';

  @override
  String get mockJapanese => '日本語';

  @override
  String get mockEnglish => 'English';

  @override
  String get mockChinese => '中文';

  @override
  String get mockKorean => '한국어';

  @override
  String get mockDaily => '日常对话';

  @override
  String get mockBusiness => '商务对话';

  @override
  String get mockAll => '全部';

  @override
  String get mockTutorial => '使用指南';

  @override
  String mockTutorialTitle(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': '和AI轻松地\n用外语聊天',
      'two': '先从一条\n轻松的消息开始。',
      'three': '用四种语言\n享受对话',
      'other': '现在还不太会说，\n也没关系。',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBody(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': '你的对话伙伴是AI。\n随时随地，轻松享受聊天。',
      'two': '如果直接开口有些紧张，\n不妨先从文字聊天开始。',
      'three': '从日常生活到商务场景。\n用你喜欢的语言，自在表达。',
      'other': '按自己的节奏，一步一步来。\n在HaloLang开始第一次对话吧。',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialConcern(String concern) {
    String _temp0 = intl.Intl.selectLogic(concern, {
      'mistakes': '说错了怎么办……',
      'other': '想不出怎么说怎么办……',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBenefit(String benefit) {
    String _temp0 = intl.Intl.selectLogic(benefit, {
      'anytime': '随时轻松聊天',
      'pace': '按自己的节奏享受对话',
      'other': '一点点建立开口的自信',
    });
    return '$_temp0';
  }

  @override
  String mockPagePosition(int page, int total) {
    return '第$page页，共$total页';
  }

  @override
  String get mockGetStarted => '立即开始';

  @override
  String get mockLegalTitle => '使用条款与隐私政策';

  @override
  String get mockTerms => '使用条款';

  @override
  String get mockPrivacy => '隐私政策';

  @override
  String get mockDocumentNotice => '仅供布局确认。不是正式法律文件或经营者信息。';

  @override
  String get mockTermsBody =>
      '1. 关于服务\nHaloLang提供与AI的文字和语音对话。\n\n2. 使用须知\nAI的回答可能不准确。请勿分享个人信息或机密信息。\n\n3. 付费方案\n购买与取消订阅遵循各应用商店的流程。\n\n此预览不保存同意记录。正式条款将在发布前确认。';

  @override
  String get mockPrivacyBody =>
      '仅处理必要的对话和设置数据。正式的存储、保留期限及外部AI处理政策将在发布前确认。\n\n此界面预览不会向外部发送输入内容，也不会在设备上永久保存。';

  @override
  String get mockAgree => '同意并继续';

  @override
  String get mockDisagree => '不同意';

  @override
  String get mockInitialSettings => '初始设置';

  @override
  String get mockInitialDescription => '设置昵称和语言，\n开始适合你的对话。';

  @override
  String get mockProfile => '个人资料设置';

  @override
  String get mockName => '昵称';

  @override
  String get mockNameHint => '请输入昵称';

  @override
  String get mockSampleName => 'Emma';

  @override
  String get mockLanguage => '语言';

  @override
  String get mockLanguageHint => '选择想练习的语言。这不会改变应用的显示语言。';

  @override
  String get mockOccupation => '职业';

  @override
  String get mockOccupationStudent => '学生';

  @override
  String get mockOccupationEmployee => '职员';

  @override
  String get mockOccupationSelfEmployed => '自由职业';

  @override
  String get mockOccupationHomemaker => '家庭主妇/主夫';

  @override
  String get mockOccupationOther => '其他';

  @override
  String get mockMode => '对话模式';

  @override
  String get mockModeHint => '选择主要想练习的对话场景。';

  @override
  String get mockSelectionNotice => '选择仅用于预览界面。不会检查使用权限或保存设置。';

  @override
  String get mockCompleteSetup => '完成设置并开始';

  @override
  String get mockSave => '保存';

  @override
  String get mockPhoto => '更改头像';

  @override
  String get mockAI => 'AI';

  @override
  String get mockMaleVoice => '男性声音';

  @override
  String get mockFemaleVoice => '女性声音';

  @override
  String get mockVoiceDescription => '使用所选语言与AI交流。';

  @override
  String get mockRandomCall => '随机通话';

  @override
  String get mockRandomDescription => '立即与推荐的声音伙伴通话';

  @override
  String get mockNewChat => '新建聊天';

  @override
  String get mockToday => '今天';

  @override
  String get mockYesterday => '昨天';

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
      'greeting': '你好！今天过得怎么样？',
      'reply': '你好！我今天去了咖啡馆。',
      'question': '听起来不错。你点了什么？',
      'answer': '一杯拿铁和一块芝士蛋糕！',
      'other': '真不错！在咖啡馆度过时光很放松呢。',
    });
    return '$_temp0';
  }

  @override
  String get mockMessageHint => '输入消息...';

  @override
  String get mockEmoji => '使用键盘输入表情';

  @override
  String get mockSend => '发送';

  @override
  String get mockMore => '更多';

  @override
  String get mockDeleteConversation => '删除此对话';

  @override
  String get chatDeleteConfirmation => '将删除此对话及消息，并删除所有日期的聊天和通话每日回顾，包括其他对话的回顾。';

  @override
  String get chatDeleteFailed => '未能完成删除。请重新打开应用检查，如果对话仍在，请再次删除。';

  @override
  String get chatDataSharingTitle => '关于分享聊天内容';

  @override
  String get chatDataSharingDetail =>
      '为了生成 AI 回复，HaloLang 会通过其服务器将你输入的消息和近期聊天内容发送给 OpenAI。你的同意会保存在此设备上；如果告知内容发生重大变化，我们会再次征求同意。';

  @override
  String get chatDataSharingAccept => '同意并发送';

  @override
  String get chatPaidPlanRequired => '在此聊天中发送消息需要标准或高级套餐。你仍然可以查看聊天记录。';

  @override
  String get mockFeedback => '对话回顾';

  @override
  String get mockReviewConversation => '回顾本次对话';

  @override
  String get videoCallTitle => '通话';

  @override
  String get videoCallEnded => '通话已结束';

  @override
  String get videoCallReturn => '返回';

  @override
  String get videoCallCancel => '取消';

  @override
  String get videoCallStart => '开始通话';

  @override
  String get videoCallConnecting => '正在连接…';

  @override
  String get videoCallConnected => '通话中';

  @override
  String get videoCallEnd => '结束通话';

  @override
  String get videoCallEndQuestion => '要结束通话吗？';

  @override
  String get videoCallContinue => '继续';

  @override
  String get videoCallMicMute => '麦克风静音';

  @override
  String get videoCallSendTurnAndMute => '发送本轮发言并静音';

  @override
  String get videoCallMicUnmute => '取消麦克风静音';

  @override
  String get videoCallSpeakerOn => '扬声器';

  @override
  String get videoCallSpeakerOff => '听筒';

  @override
  String get videoCallMicrophoneRationale => '语音对话需要使用麦克风。';

  @override
  String get videoCallRealtimeNotice =>
      '音频会直接发送至 OpenAI Realtime API。安全检查与通话同时进行，因此问题被检测到之前，AI 音频可能已经播放。检测到问题时将停止通话。';

  @override
  String get videoCallQwenValidationNotice =>
      '这是验证用通话。麦克风开启时，音频会经由 PC 上的验证中继发送至 Alibaba Cloud Model Studio（Qwen Realtime，新加坡），并自动检测发言结束。静音会停止发送音频。系统使用 OpenAI Moderation 检查 Qwen 的输入转写，仅在检查通过后生成回复。AI 回复文本也会在播放前接受检查，之后才播放完整回复音频。HaloLang 中继不保存音频和对话内容（各服务的处理遵循其各自条款）。你的同意会保存在此设备上；如果重要内容发生变化，我们会再次征求同意。';

  @override
  String get videoCallClosedTestNotice =>
      '这是封闭测试通话。麦克风开启时，音频经 HaloLang 中继发送至 Alibaba Cloud Model Studio（Qwen Realtime，新加坡）。OpenAI Moderation 检查输入转写和 AI 回复文本，仅播放通过检查的回复。静音会停止发送音频。同意记录和通话历史保存在本设备上。';

  @override
  String get videoCallOnDeviceNotice =>
      '语音在设备上识别和合成，不会向外发送。识别出的文本会通过 HaloLang 服务器发送至 OpenAI，以进行安全检查和生成回复。对话记录自最后更新起保留90天，可在设置中删除。你的同意会保存在此设备上；如果告知内容发生重大变化，我们会再次征求同意。';

  @override
  String get videoCallConsentAgree => '同意并开始通话';

  @override
  String get videoCallTranslationUnavailable => '目前无法使用翻译。';

  @override
  String get videoCallMonthlyCostLimit => '已达到本月通话额度。下个月初（UTC）可继续使用。';

  @override
  String get videoCallConnectionFailure => '无法连接通话。请检查网络后重试。';

  @override
  String get videoCallAuthorizationFailure => '当前无法使用通话，请检查使用权限。';

  @override
  String get videoCallFeaturePaused => '通话功能当前已暂停，请稍后再试。';

  @override
  String get videoCallUsageLimit => '已达到通话使用上限，请稍后再试。';

  @override
  String get videoCallCapacityBusy => '当前通话较为繁忙，请稍后重试。';

  @override
  String get videoCallUnavailable => '通话服务暂时不可用。';

  @override
  String get videoCallAudioFailure => '无法启动音频，请检查麦克风和扬声器设置。';

  @override
  String get videoCallPermissionFailure => '需要麦克风权限才能开始通话。';

  @override
  String get videoCallPermissionPermanentlyDenied => '麦克风权限未获允许，请在设备设置中允许使用。';

  @override
  String get videoCallOpenSettings => '打开设备设置';

  @override
  String get videoCallSessionExpired => '通话会话已过期，通话已结束。';

  @override
  String get videoCallSettingsFailure => '无法打开设置，请在设备设置中允许使用麦克风。';

  @override
  String get videoCallStopUnconfirmed => '无法确认通话已断开。';

  @override
  String get videoCallSafetyBlocked => '检测到安全问题后，通话已结束。';

  @override
  String get videoCallWaiting => '正在等待 AI 回复…';

  @override
  String get videoCallNoTranscript => '暂无字幕。';

  @override
  String get videoCallYou => '你';

  @override
  String get videoCallAssistant => 'AI';

  @override
  String get mockEndCallQuestion => '结束通话吗？';

  @override
  String get mockEndCall => '结束';

  @override
  String get mockContinue => '继续';

  @override
  String get mockCallTime => '03:24';

  @override
  String get mockCallPreview => '显示示例 · 未连接、未录音';

  @override
  String get mockCallOriginal => '周末你喜欢做什么？';

  @override
  String get mockCallTranslation => '周末你喜欢做什么？';

  @override
  String get mockSubtitles => '字幕';

  @override
  String get mockTranslation => '翻译';

  @override
  String get mockUnmute => '取消静音';

  @override
  String get mockMute => '静音';

  @override
  String get mockSpeaker => '扬声器';

  @override
  String get mockCallSettings => '通话与回顾';

  @override
  String get mockCallFeedback => '通话结束后回顾';

  @override
  String get mockDataManagement => '数据管理';

  @override
  String get mockDeleteHistory => '删除所有聊天记录';

  @override
  String get mockResetProfile => '重置个人资料';

  @override
  String get mockDeleteAccount => '删除服务器账户';

  @override
  String get mockLogin => '登录';

  @override
  String get accountTitle => '账号';

  @override
  String get accountDeletionLiveDetail =>
      '这将删除你的服务器账号、聊天上下文及相关数据。请求受理后将无法使用服务器功能，但此设备上的个人资料和设置会保留。';

  @override
  String get accountDeletionConfirm => '我确认删除账号及服务器数据';

  @override
  String get accountDeletionPending => '删除请求已受理，处理可能需要几分钟。';

  @override
  String get accountDeletionRetrying => '服务器正在重试删除。请稍后查看进度。';

  @override
  String get accountDeletionCompleted => '服务器账号及相关数据已删除。';

  @override
  String get accountDeletionUnknown => '无法在此设备上确认删除请求。';

  @override
  String get accountDeletionCheck => '查看删除进度';

  @override
  String get accountDeletionClearReceipt => '清除此设备上的受理记录';

  @override
  String get accountDeletionRecentLogin => '要删除账号，请在账号页面退出后重新登录。';

  @override
  String get accountDeletionCleanupFailed => '删除请求已受理，但无法清除此设备的登录信息。请再次查看删除进度。';

  @override
  String get accountDeletionOperationFailed => '无法确认删除进度。请稍后重试。';

  @override
  String get aiReportTitle => '举报回复';

  @override
  String get aiReportDetail => '选择原因后会提交举报。只会发送回复标识和原因，不会发送对话内容。';

  @override
  String get aiReportHarmful => '危险或有害内容';

  @override
  String get aiReportSexual => '色情内容';

  @override
  String get aiReportHate => '歧视或骚扰';

  @override
  String get aiReportOther => '其他';

  @override
  String get aiReportAccepted => '举报已受理。';

  @override
  String get aiReportExpired => '此回复已无法举报。';

  @override
  String get aiReportFailed => '无法提交举报，请重试。';

  @override
  String get accountLoginDetail => '请在浏览器中登录 HaloLang 以使用聊天功能。';

  @override
  String get accountEmail => '电子邮箱';

  @override
  String get accountPassword => '密码';

  @override
  String get accountNewPassword => '新密码';

  @override
  String get accountVerificationCode => '验证码';

  @override
  String get accountAuthenticatorSetup => '请在身份验证器应用中输入此密钥。';

  @override
  String get accountSmsMfa => '短信';

  @override
  String get accountEmailMfa => '电子邮件';

  @override
  String get accountAuthenticatorMfa => '身份验证器';

  @override
  String get accountContinue => '继续';

  @override
  String get accountBackToLogin => '返回登录';

  @override
  String get accountPasswordResetComplete => '密码已更改，请登录。';

  @override
  String get accountSendResetCode => '发送验证码';

  @override
  String get accountForgotPassword => '忘记密码？';

  @override
  String get accountLogoutDetail => '退出登录会清除此设备上显示的聊天记录，但不会删除服务器上保存的对话数据。';

  @override
  String get accountLogout => '退出登录';

  @override
  String get accountOperationFailed => '无法完成账号操作，请重试。';

  @override
  String get accountFieldsRequired => '请填写必填项。';

  @override
  String get accountSessionExpired => '登录已过期，请重新登录。';

  @override
  String get accountRevocationFailed => '已退出此设备，但未能撤销服务器端的会话。';

  @override
  String get chatServerDataSharingDetail =>
      '为了生成 AI 回复，HaloLang 会将你的消息和对话上下文发送给 OpenAI。HaloLang 会在服务器上限时保存近期对话上下文，以便生成后续回复。你的同意会保存在此设备上；如果告知内容发生重大变化，我们会再次征求同意。';

  @override
  String get chatServerDeleteConfirmation =>
      '从此设备和服务器删除此对话及消息，并删除所有日期的聊天和通话每日回顾，包括其他对话的回顾。';

  @override
  String get chatHistorySavedOnServer =>
      '已完成收发的消息保存在服务器上，不保存在此设备上。对话最后更新90天后将无法查看。';

  @override
  String get chatHistoryLoadError => '无法加载聊天记录。';

  @override
  String get chatHistoryRefresh => '刷新聊天记录';

  @override
  String get settingDeleteServerHistoryDetail =>
      '删除此设备上的聊天，以及此账号在服务器上的所有聊天记录。个人资料、设置和购买记录不会更改。';

  @override
  String get settingServerHistoryDeleted => '已删除所有聊天记录。';

  @override
  String get settingHistoryDeleteFailed => '未能完成聊天记录删除，请重试。';

  @override
  String get settingHistoryDeleteSignIn => '请登录后删除服务器上的聊天记录。';

  @override
  String get mockRetention => '对话最后更新90天后，其服务器记录及相关反馈将无法查看，并在到期后删除。';

  @override
  String get mockLegalSection => '使用须知';

  @override
  String get mockSubscription => '订阅';

  @override
  String get mockFree => 'Free';

  @override
  String get mockStandard => '标准方案';

  @override
  String get mockPremium => '高级方案';

  @override
  String get mockFreeDescription => '轻松体验的基础方案。';

  @override
  String get mockStandardDescription => '使用四种语言进行日常和商务聊天。';

  @override
  String get mockPremiumDescription => '四种语言聊天及语音通话。';

  @override
  String get subscriptionChatConditions =>
      '所有套餐均须登录，不设聊天次数额度。短时间内请求过多可能会受到临时限制。';

  @override
  String get mockFreeFeatures => '仅支持日语和英语日常文字聊天。根据使用情况，免费聊天可能会受到临时限制。';

  @override
  String get mockStandardFeatures =>
      '使用日语、英语、简体中文和韩语进行日常及商务聊天，并使用高性能模型。仅限男性角色，不含语音通话。';

  @override
  String get mockPremiumFeatures =>
      '四种语言的日常及商务聊天和语音通话，每日最多30分钟、每月最多930分钟。可选择男性或女性角色。';

  @override
  String get mockStandardPrice => '¥1,480 / 月（示例）';

  @override
  String get mockPremiumPrice => '¥2,680 / 月（示例）';

  @override
  String get mockPriceNotice => '价格为拟议方案，无法在此示例页面购买。';

  @override
  String get mockRecommended => '推荐';

  @override
  String get mockViewDetails => '查看详情';

  @override
  String get mockPlanDetail => '方案详情';

  @override
  String get mockContractStatus => '订阅状态';

  @override
  String get mockContractUnverified => '未确认（此预览不获取订阅信息）';

  @override
  String get mockPurchase => '购买';

  @override
  String get subscriptionChangePlan => '更改为此方案';

  @override
  String get mockRestore => '恢复购买';

  @override
  String get mockRenewalNotice =>
      '订阅会自动续费。请在App Store或Google Play的订阅设置中停止续费。恢复购买不会恢复对话记录。';

  @override
  String get subscriptionManageInStore => '在商店管理订阅';

  @override
  String get subscriptionRequestRefund => '向商店申请退款';

  @override
  String subscriptionExternalDestination(String url) {
    return '跳转地址：$url';
  }

  @override
  String get subscriptionRefundNotice => '退款资格由购买商店根据适用法律和商店流程决定，不保证退款。';

  @override
  String get subscriptionDeletionNotice => '删除应用或设备数据不会取消订阅。';

  @override
  String get subscriptionStoreOpenFailed =>
      '无法打开页面。请复制上方显示的网址并在浏览器中打开，然后按照商店的说明停止续订或申请退款。';

  @override
  String get mockCommercialLaw => '特定商取引法相关信息';

  @override
  String mockLegalHeading(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '销售经营者',
      'representative': '负责人',
      'address': '地址',
      'contact': '联系方式',
      'price': '销售价格',
      'payment': '支付方式',
      'delivery': '服务提供时间',
      'cancellation': '取消订阅（停止自动续费）',
      'other': '退货与退款',
    });
    return '$_temp0';
  }

  @override
  String mockLegalBody(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '待确认（示例）',
      'representative': '待确认（示例）',
      'address': '待确认（示例）',
      'contact': '请使用设置中的联系我们。',
      'price': '请查看应用内的订阅页面。',
      'payment': 'Apple App Store及Google Play支付。',
      'delivery': '正式条件将在发布前确认。',
      'cancellation': '可在App Store或Google Play订阅设置中停止自动续费。',
      'other': '将在发布前根据各商店退款规则进行法律确认。',
    });
    return '$_temp0';
  }

  @override
  String get mockContact => '联系我们';

  @override
  String get mockCategory => '类别';

  @override
  String get mockSelect => '请选择';

  @override
  String mockContactCategory(String category) {
    String _temp0 = intl.Intl.selectLogic(category, {
      'bug': '故障报告',
      'purchase': '购买与订阅',
      'account': '账户与删除',
      'ai': '报告AI回答',
      'other': '其他',
    });
    return '$_temp0';
  }

  @override
  String get mockContactBody => '咨询内容';

  @override
  String get mockContactHint => '请输入咨询内容';

  @override
  String get mockReplyEmail => '回复邮箱（可选）';

  @override
  String get mockEmailHint => 'name@example.com';

  @override
  String get mockReplyHint => '未填写邮箱时无法单独回复。';

  @override
  String get mockContactSafety => '请勿填写密码、认证令牌、购买令牌或不必要的个人信息。不会自动发送聊天记录或设备信息。';

  @override
  String get contactAccepted => '已收到您的咨询。';

  @override
  String get subscriptionPending => '正在等待商店或服务器确认购买。';

  @override
  String get subscriptionCanceled => '购买已取消。';

  @override
  String get subscriptionVerified => '购买已验证。';

  @override
  String get subscriptionUnverified => '未能验证此账号的有效购买。';

  @override
  String subscriptionMonthlyPrice(String price) {
    return '$price／月';
  }

  @override
  String get subscriptionTrialNotice =>
      '符合条件的用户可享受3天免费试用。试用结束后将按显示的月费自动续订。资格由商店判定。';

  @override
  String get subscriptionRestoreWaiting => '正在等待商店返回恢复结果。';

  @override
  String get subscriptionSalesPaused => '付费方案尚未开售。已购买的方案仍可恢复。';

  @override
  String get feedbackConsent =>
      '此聊天中保存在此设备上的近期消息将发送给 OpenAI 进行分析。结果保存在此设备上，可以在此处删除，也可以随聊天删除。生成反馈有单独的每日额度，与聊天无关。';

  @override
  String get feedbackDeleteConfirmation => '删除此反馈，保留原聊天。';

  @override
  String get feedbackInformational => '此 AI 反馈仅针对本次对话，不评估您的整体语言水平。';

  @override
  String get feedbackInsufficient => '对话内容不足以生成反馈，请继续聊天后重试。';

  @override
  String get feedbackPlanRequired => '生成反馈需要标准版或更高套餐。';

  @override
  String get feedbackUnscored => '缺少评估依据';

  @override
  String feedbackPracticeHint(String hint) {
    String _temp0 = intl.Intl.selectLogic(hint, {
      'varyVocabulary': '试着用不同词语表达同一个意思。',
      'addReason': '试着补充一句简短的理由。',
      'shorterSentences': '试着把长句分成几个短句。',
      'checkGrammar': '检查主语和动词的搭配。',
      'other': '试着向对方提出一个后续问题。',
    });
    return '$_temp0';
  }

  @override
  String get feedbackStrength => '本次对话中观察到的优点';

  @override
  String get feedbackNextStep => '下一步可以尝试';

  @override
  String feedbackEvidenceMessage(int messageIndex) {
    return '依据：发言 $messageIndex';
  }

  @override
  String feedbackEvidenceCallMessage(int sessionIndex, int messageIndex) {
    return '第 $sessionIndex 次通话，发言 $messageIndex';
  }

  @override
  String get contactInvalid => '请检查输入内容。';

  @override
  String get contactFailed => '无法确认是否收到。已保留输入内容，您可以原样重试。';

  @override
  String get mockAccountRetention => '服务器同步将停止。设备上的对话和设置会保留。此预览不会提交删除请求。';

  @override
  String get mockAccountWarning =>
      '删除账户不会取消订阅，费用可能继续产生。请在App Store或Google Play中单独取消订阅以停止续费。删除后使用付费功能可能需要重新验证购买。';

  @override
  String get mockManageSubscription => '管理商店订阅';

  @override
  String get mockAccountAcknowledgement => '我理解订阅需要单独取消';

  @override
  String get mockFeedbackDate => '2026年11月20日 10:30（示例）';

  @override
  String get mockFeedbackNotice => 'AI参考信息的显示示例，不是对整体语言能力的评价。未进行实际对话分析。';

  @override
  String mockFeedbackAxis(String axis) {
    String _temp0 = intl.Intl.selectLogic(axis, {
      'vocabulary': '词汇',
      'structure': '句子结构',
      'clarity': '表达清晰度',
      'grammar': '语法运用',
      'other': '自然表达',
    });
    return '$_temp0';
  }

  @override
  String mockScore(int value) {
    return '$value / 5';
  }

  @override
  String get mockFeedbackSummary => '你能用简短清晰的句子表达日常话题中的想法。';

  @override
  String get mockHints => '下次对话的小建议';

  @override
  String get mockFeedbackHints => '• 补充一个简短的理由，让对话更丰富。\n\n• 试着向对方提问。';

  @override
  String get mockDeleteFeedback => '删除此回顾';

  @override
  String get mockErrorTitle => '无法连接';

  @override
  String get mockErrorBody => '请检查网络连接，\n然后重试。';

  @override
  String get mockRetry => '重试';

  @override
  String get chatEmpty => '发送消息，开始对话。';

  @override
  String get chatInputHint => '输入消息...';

  @override
  String get chatSend => '发送消息';

  @override
  String get chatRetry => '重试';

  @override
  String get chatSending => '正在发送';

  @override
  String get chatStreaming => '正在生成回复...';

  @override
  String get chatTypingIndicator => '...';

  @override
  String get chatMessageFailed => '消息发送失败';

  @override
  String get chatInterrupted => '回复已中断';

  @override
  String get chatMessageTooLong => '消息不能超过 2,000 个字符。';

  @override
  String get chatUnavailable => '聊天服务暂不可用。请检查服务配置后重试。';

  @override
  String get chatInvalidInput => '请检查消息后重试。';

  @override
  String get chatSafetyBlocked => '出于安全原因，无法显示此回复。请尝试发送其他内容。';

  @override
  String get chatAuthenticationFailed => '无法验证会话，请重试。';

  @override
  String get chatAppCheckFailed => '应用验证失败。请重新启动应用后重试。';

  @override
  String get chatRateLimited => '请求过于频繁，请稍后重试。';

  @override
  String get chatQuotaExceeded => '已达到使用上限。';

  @override
  String get chatFreeMonthlyBudget => '此账户已达到本月免费聊天额度。下个月月初（UTC）可恢复使用。';

  @override
  String get chatRequestConflict => '另一个回复正在处理中，请重试。';

  @override
  String get chatTimedOut => '回复超时，请重试。';

  @override
  String get chatServiceUnavailable => '服务暂时不可用，请稍后重试。';

  @override
  String get chatNetworkError => '连接失败。请检查网络后重试。';

  @override
  String get chatUnknownError => '发生错误，请重试。';

  @override
  String chatRetryAt(String time) {
    return '$time后可重试。';
  }

  @override
  String get chatProfileLoadError => '无法加载学习设置。';

  @override
  String get chatListEmpty => '还没有对话。开始新聊天吧。';

  @override
  String get chatListNoMatches => '没有符合此筛选条件的对话。';

  @override
  String get chatListNoMessages => '暂无消息';

  @override
  String get chatConversationUnavailable => '无法从聊天记录打开此对话。';

  @override
  String get chatNotSaved => '对话仅在应用运行期间保留，不会保存到设备。关闭应用后将会消失。';

  @override
  String get occupationSelectNotice => '选填。仅在付费套餐的商务会话中练习职业场景时，才会将职业类型发送到服务器。';

  @override
  String get chatScenarioPick => '选择场景';

  @override
  String get chatScenarioPickerTitle => '要练习的工作场景';

  @override
  String get chatScenarioRandom => '随机选择';

  @override
  String get chatScenarioNone => '普通对话';

  @override
  String chatScenarioCounterpart(String role) {
    return '对方角色：$role';
  }

  @override
  String chatScenarioGoal(String goal) {
    return '目标：$goal';
  }

  @override
  String get chatScenarioDisclaimer => 'AI 扮演的是虚构角色，不提供专业建议。';

  @override
  String get chatScenarioNoticeTitle => '关于工作场景练习';

  @override
  String get chatScenarioNoticeDetail =>
      '此会话将在与你职业相符的虚构工作场景中练习。请勿输入真实客户或同事的信息、公司机密或个人信息，请改用虚构内容。AI 不提供专业判断或建议。练习过的场景和词汇使用情况会保存为学习记录，可随时在设置中删除。';

  @override
  String get chatScenarioNoticeAccept => '我已确认';

  @override
  String get settingLearningRecords => '学习记录';

  @override
  String get learningRecordsTitle => '学习记录';

  @override
  String get learningRecordsDescription =>
      '记录在 Standard / Premium 的职业场景聊天中练习过的场景、词汇和反馈提示次数。Free 套餐不会新增记录，但可以查看和删除已有记录。不保存会话正文。记录自最后一次使用起180天后自动删除。删除聊天记录不会删除学习记录，请在此处删除。';

  @override
  String get learningRecordsEmpty => '还没有学习记录。在商务会话中选择职业场景练习后，会记录在这里。';

  @override
  String get learningRecordsLoadFailed => '无法加载学习记录。';

  @override
  String get learningRecordsRetry => '重试';

  @override
  String learningRecordsPracticedScenes(int count, int total) {
    return '练习过的场景 $count / $total';
  }

  @override
  String get learningRecordsHints => '反馈提示';

  @override
  String learningRecordsHintCount(int count) {
    return '$count 次';
  }

  @override
  String learningRecordsLastUsed(String date) {
    return '最后使用：$date';
  }

  @override
  String get learningRecordsNone => '暂无';

  @override
  String get learningRecordsCatalogUnavailable => '无法加载场景和词汇的名称。';

  @override
  String get learningRecordsDelete => '删除此记录';

  @override
  String get learningRecordsDeleteAll => '全部删除';

  @override
  String get learningRecordsDeleteTitle => '要删除此学习记录吗？';

  @override
  String learningRecordsDeleteDetail(String target) {
    return '将删除“$target”的学习记录。聊天记录不会被删除。';
  }

  @override
  String get learningRecordsDeleteConfirm => '删除';

  @override
  String get learningRecordsDeleteFailed => '无法删除。请稍后再试。';

  @override
  String get chatScenarioNotAvailable => '你的套餐无法使用此场景。请确认套餐，或以普通对话继续。';

  @override
  String learningRecordsRecordTarget(String occupation, String language) {
    return '$occupation · $language';
  }

  @override
  String get learningRecordsVocabulary => '词汇';

  @override
  String get learningRecordsVocabularyUsed => '已使用';

  @override
  String get learningRecordsVocabularyPresented => '已出现・未使用';

  @override
  String get learningRecordsDeleteAllTitle => '要删除所有学习记录吗？';

  @override
  String get learningRecordsDeleteAllDetail => '此操作无法撤销。聊天记录不会被删除。';

  @override
  String get learningRecordsDeleted => '已删除学习记录。';

  @override
  String get learningRecordsRateLimited => '操作过于频繁。请稍等片刻后再试。';

  @override
  String get occupationNotSelected => '不选择';

  @override
  String get externalAiConsentTitle => '关于外部 AI 处理';

  @override
  String get externalAiConsentDraftNotice => '这是开发用的暂定文件。正式版发布时将再次确认您的同意。';

  @override
  String get externalAiConsentIntro =>
      'HaloLang 的 AI 对话功能会将您输入的内容发送到外部 AI 服务进行处理。HaloLang 不会将发送的内容用于训练或质量改进。外部 AI 服务如何处理这些内容，请查看隐私政策。';

  @override
  String get externalAiConsentSessionNotice => '即使您已同意，应用重新启动时也会再次确认您的同意。';

  @override
  String get externalAiConsentChatTitle => '聊天';

  @override
  String get externalAiConsentChatBody =>
      '聊天内容和对话上下文会经由我们的服务器临时发送给 OpenAI，用于安全检查和生成回复。';

  @override
  String get externalAiConsentCallTitle => '语音通话（提供时）';

  @override
  String get externalAiConsentCallBody =>
      '麦克风音频会经由 AWS 上的中继发送给 Qwen Realtime，用于语音识别、生成回复和语音合成。转写文本和 AI 回复由 OpenAI 进行安全检查。不会发送摄像头画面。';

  @override
  String get externalAiConsentFeedbackTitle => '对话回顾';

  @override
  String get externalAiConsentFeedbackBody =>
      '生成回顾时，会将对话文本经由我们的服务器临时发送给 OpenAI，用于安全检查和生成回顾。';

  @override
  String get externalAiConsentHandlingTitle => '保存与保留';

  @override
  String get externalAiConsentHandlingBody =>
      '我们不会在服务器上将对话内容保存为记录。外部 AI 服务可能会为监控滥用等目的在一定期间内保留数据。详情请查看隐私政策。';

  @override
  String get externalAiConsentDeclineTitle => '如果不同意';

  @override
  String get externalAiConsentDeclineBody =>
      '即使不同意也可以使用本应用，但无法使用聊天、语音通话、回顾等使用 AI 的功能。开始使用这些功能时，可以重新表示同意。';

  @override
  String get externalAiConsentAccept => '同意';

  @override
  String get externalAiConsentDecline => '不同意并继续';

  @override
  String get externalAiConsentClose => '不同意并返回';

  @override
  String get externalAiConsentSaveFailed => '无法保存您的回答。请重试。';

  @override
  String get externalAiConsentOpen => '查看外部 AI 处理说明';

  @override
  String get settingExternalAiConsent => '外部 AI 处理同意';

  @override
  String get externalAiConsentSettingsTitle => '外部 AI 处理同意';

  @override
  String get externalAiConsentSettingsDescription =>
      '您可以在此查看或撤回对外部 AI 处理的同意。撤回后，聊天、通话和回顾等功能将停止今后的外部 AI 请求。已发送的内容可能无法收回。设备上的聊天记录和回顾结果会保留，直到您删除或达到保存期限。';

  @override
  String get externalAiConsentStatusHeading => '当前同意状态';

  @override
  String get externalAiConsentStatusAccepted => '已同意';

  @override
  String get externalAiConsentStatusDeclined => '未同意';

  @override
  String get externalAiConsentStatusNotAnswered => '尚未回答';

  @override
  String get externalAiConsentStatusReconsentRequired => '请重新确认您对外部 AI 处理的同意。';

  @override
  String get externalAiConsentSettingsLoadFailed =>
      '无法确认同意状态。请重试。无法确认状态时，不会允许向外部 AI 发送数据。';

  @override
  String get externalAiConsentSettingsRetry => '重新确认状态';

  @override
  String get externalAiConsentWithdraw => '撤回外部 AI 处理同意';

  @override
  String get externalAiConsentWithdrawn => '已撤回同意。今后将停止向外部 AI 发送数据。';

  @override
  String get chatExternalAiConsentRequired => '要使用聊天，需要同意由外部 AI 进行处理。';

  @override
  String get videoCallExternalAiConsentRequired => '要使用通话，需要同意由外部 AI 进行处理。';
}
