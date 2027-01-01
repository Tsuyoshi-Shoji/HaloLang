// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Japanese (`ja`).
class AppLocalizationsJa extends AppLocalizations {
  AppLocalizationsJa([String locale = 'ja']) : super(locale);

  @override
  String get supportEmailInstructions =>
      'お問い合わせや個人情報の請求方法については、以下のアドレスに日本語でご連絡ください。会話本文、音声、購入証明、請求コード、端末ID、パスワード、認証情報は送らないでください。メールの送信だけでは本人確認や削除は完了しません。';

  @override
  String get privacyRequestTitle => 'お問い合わせ・個人情報の請求';

  @override
  String get privacyRequestInstructions =>
      'お問い合わせは外部フォームで受け付けます。フォーム・案内・返信は日本語のみです。個人情報の請求はコードなしでも送れます。端末のサーバー記録の照合にはコード発行後、フォーム送信とこの端末での確認が必要です。';

  @override
  String get privacyRequestOpenForm => '問い合わせフォームを開く';

  @override
  String get privacyRequestIssueCode => '請求コードを発行';

  @override
  String get privacyRequestCodeInstructions =>
      'コードは今だけ表示されます。フォームに入力してから、この端末で受付番号とコードを確認してください。';

  @override
  String get privacyRequestCaseNumber => '受付番号';

  @override
  String get privacyRequestCode => '請求コード';

  @override
  String get privacyRequestConfirm => 'この端末で確認';

  @override
  String get privacyRequestConfirmed => '端末の確認が完了しました。請求の処理はまだ完了していません。';

  @override
  String get privacyRequestInvalid => '受付番号と請求コードを確認してください。';

  @override
  String get privacyRequestAuthentication => '端末を確認できませんでした。時間をおいて再試行してください。';

  @override
  String get privacyRequestRateLimited => '発行回数の上限に達しました。時間をおいて再試行してください。';

  @override
  String get privacyRequestConflict => '処理が競合しました。入力内容を確認してください。';

  @override
  String get privacyRequestUnavailable => '利用できません。時間をおいて再試行してください。';

  @override
  String get occupationOfficeWorker => '会社員（一般事務・営業事務）';

  @override
  String get occupationSales => '営業';

  @override
  String get occupationSoftwareEngineer => 'ITエンジニア';

  @override
  String get occupationHospitality => 'ホテル・接客業';

  @override
  String get occupationRetail => '販売員';

  @override
  String get occupationFoodService => '飲食店スタッフ';

  @override
  String get occupationNurseCaregiver => '看護・介護職';

  @override
  String get occupationStudentJobSeeker => '学生・就職活動';

  @override
  String get occupationManager => '管理職';

  @override
  String get occupationMarketing => 'マーケティング・広報';

  @override
  String get occupationCustomerSupport => 'カスタマーサポート';

  @override
  String get occupationDesigner => 'デザイナー';

  @override
  String get occupationTeacher => '教員・講師';

  @override
  String get occupationLogistics => '物流・貿易';

  @override
  String get occupationTourismGuide => '観光ガイド・旅行業';

  @override
  String get occupationResearcher => '研究職';

  @override
  String get occupationGovernmentPublicService => '官公庁・公務員（外交官・海外勤務含む）';

  @override
  String get occupationNone => '該当なし';

  @override
  String get legalReleaseUnavailable =>
      '利用規約とプライバシーポリシーはまだ正式に承認されていません。この版の HaloLang はご利用いただけません。';

  @override
  String get callListVoiceExamples => '声の種類の表示例（提供状況は未確認）';

  @override
  String get callListProfileError => 'プロフィールを読み込めませんでした。設定を確認するか、再試行してください。';

  @override
  String get callListEntitlementError => '利用権を確認できません。通話は開始できません。再試行してください。';

  @override
  String get callListPremiumRequired => 'ビジネス会話はスタンダードまたはプレミアムの対象です。';

  @override
  String get callListFreeRestriction => '通話はプレミアムプランで利用できます。';

  @override
  String get callListAvailabilityUnavailable => '声の提供状況を確認できないため、通話はまだ開始できません。';

  @override
  String get callListOpenSettings => 'プロフィール設定を確認';

  @override
  String get settingPreviewNotice => '画面のみの表示です。送信・削除はまだできません。';

  @override
  String get settingNotSet => '未設定';

  @override
  String get settingPersonalDetailsNotice =>
      '職業は任意です。端末に保存します。職業別シナリオを使うときだけ職業の種類をサーバーへ送信します。';

  @override
  String get settingCallFeaturesUnavailable => '通話の字幕・翻訳と、通話後の振り返り設定を変更できます。';

  @override
  String get settingFeedbackExplanation =>
      'オンにすると、字幕の設定にかかわらず、通話中のあなたの確定した発話テキストを端末のメモリに一時保持します。通話終了後にOpenAIへ送って振り返りを生成し、結果のみ端末に保存します。分析用の発話は保存しません。オフにすると分析用の一時入力を破棄します。結果は履歴から削除できます。';

  @override
  String get settingFeedbackEnable => '設定をオンにする';

  @override
  String get settingDeleteHistoryDetail =>
      '端末内の会話・メッセージ・振り返りをすべて削除します。プロフィールや購入状態は削除されません。';

  @override
  String get settingDeleteSessionHistoryDetail =>
      'このアプリの起動中に保持しているチャットとメッセージをすべて削除します。プロフィール、設定、購入状態は変更されません。';

  @override
  String get settingDeleteHistoryConfirm => '削除する';

  @override
  String get settingSessionHistoryDeleted => '起動中のチャット履歴をすべて削除しました。';

  @override
  String get settingResetProfileDetail =>
      '表示名・画像・学習言語・会話モードを初期化します。会話履歴やストア契約は削除されません。';

  @override
  String get settingAccountRetention => 'サーバーの同期を停止します。端末内の会話履歴・設定は保持されます。';

  @override
  String get settingPhotoCamera => '写真を撮る';

  @override
  String get settingPhotoLibrary => '写真を選ぶ';

  @override
  String get settingPhotoRemove => '画像を削除';

  @override
  String get settingPhotoError =>
      '画像を読み込めませんでした。JPEGまたはPNGを選び直してください（10 MiB・1600万画素以下）。';

  @override
  String get settingPhotoAccessError => '画像を選択できませんでした。端末の権限設定や空き容量を確認してください。';

  @override
  String get settingCameraExplanation => 'プロフィール画像の撮影にカメラを使用します。';

  @override
  String get settingUnavailable => 'この機能はまだ利用できません。';

  @override
  String get settingDiscardChanges => '保存していない変更を破棄しますか？';

  @override
  String get settingDiscard => '破棄する';

  @override
  String get startupSaving => '保存中…';

  @override
  String get startupRetry => '再試行';

  @override
  String get startupClose => '閉じる';

  @override
  String get startupLoadError =>
      '保存状態を読み込めませんでした。データは変更していません。端末をロック解除してから再試行してください。';

  @override
  String get startupSaveError => '保存できませんでした。この画面でもう一度操作してください。';

  @override
  String get termsDraftNotice => '開発用の暫定文書です。正式版の公開時には改めて同意を確認します。';

  @override
  String get termsLoadError => '文書を読み込めませんでした。全文を確認できるまで同意できません。';

  @override
  String get termsDeclined => '同意していないため、利用は開始されません。アプリを閉じてください。';

  @override
  String get initialSettingsNameError =>
      '名前は前後の空白を除いて1〜32文字で入力してください。改行・制御文字は使えません。';

  @override
  String get initialSettingsEntitlementUnknown =>
      '利用権を確認できません。日本語・英語の日常会話をローカル設定として保存できます。有料対象は確認後に選択できます。現在のプランが変更されたわけではありません。';

  @override
  String get initialSettingsChecking => '利用権を確認中…';

  @override
  String get initialSettingsSelectionUnavailable =>
      'この選択には対応する利用権の確認が必要です。利用可能な言語・会話モードを選び直してください。';

  @override
  String get homeUnavailable => 'この機能はまだ利用できません。AI会話・通話・購入は提供していません。';

  @override
  String get appTitle => 'HaloLang';

  @override
  String get homeGreeting => 'AI と話して外国語を練習しよう';

  @override
  String get mockPreview => '画面モック · 通信／保存は行いません';

  @override
  String get mockPreviewLanguage => 'プレビューの表示言語';

  @override
  String get mockScreenList => '画面一覧';

  @override
  String get mockNoAction => '画面モックのため、送信・保存・購入・削除や端末機能の操作は行いません。';

  @override
  String get mockBack => '戻る';

  @override
  String get mockHome => 'ホーム';

  @override
  String get mockChat => 'チャット';

  @override
  String get mockCalls => '通話';

  @override
  String get calendarTitle => '学習カレンダー';

  @override
  String get calendarNavigationLabel => 'カレンダー';

  @override
  String get calendarPreviousMonth => '前の月';

  @override
  String get calendarNextMonth => '次の月';

  @override
  String get calendarChatHeading => 'チャット';

  @override
  String get calendarCallHeading => '通話';

  @override
  String get calendarNoFeedback => 'この日のフィードバックはまだありません。';

  @override
  String get calendarGenerateChatFeedback => 'チャットの振り返りを更新';

  @override
  String get calendarChatFeedbackConsent =>
      'この日のチャットで送信した、端末に保存されている直近のあなたの発言を OpenAI に送信し、フィードバックを生成します。結果は端末に保存され、この画面で削除できます。';

  @override
  String get calendarDeleteFeedback => 'この日のフィードバックを削除';

  @override
  String get calendarDeleteFeedbackConfirmation =>
      'この日のフィードバック結果だけを削除します。会話履歴は削除されません。';

  @override
  String get calendarUnavailable => 'カレンダーのフィードバックを読み込めませんでした。';

  @override
  String get calendarCallFeedbackFailed =>
      '通話フィードバックを保存できませんでした。通話画面で再試行してください。';

  @override
  String get callFeedbackInsufficient => '通話の発言が足りないため、振り返りを作成できませんでした。';

  @override
  String get mockSettings => '設定';

  @override
  String get mockSplash => 'スプラッシュ';

  @override
  String get mockWelcome => 'ようこそ！';

  @override
  String get mockHomeDescription => 'チャットや通話で\n会話の練習をはじめましょう。';

  @override
  String get mockHomeSettingsNote => '設定されている言語、会話モードで開始されます';

  @override
  String get mockStartChat => 'チャットで話す';

  @override
  String get mockStartCall => '通話で話す';

  @override
  String get mockChatDescription => 'メッセージで\n気軽に会話練習';

  @override
  String get mockCallDescription => '音声で\n実践的に会話練習';

  @override
  String get mockJapanese => '日本語';

  @override
  String get mockEnglish => 'English';

  @override
  String get mockChinese => '中文';

  @override
  String get mockKorean => '한국어';

  @override
  String get mockDaily => '日常会話';

  @override
  String get mockBusiness => 'ビジネス会話';

  @override
  String get mockAll => 'すべて';

  @override
  String get mockTutorial => 'チュートリアル';

  @override
  String mockTutorialTitle(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': 'AIと気軽に\n外国語で会話',
      'two': 'まずは、\n気軽なメッセージから。',
      'three': '4つの言語で\n会話を楽しもう',
      'other': '今はまだ、うまく話せなくても\n大丈夫。',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBody(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': 'あなたの会話相手はAI。\nいつでも、気負わず会話を楽しめます。',
      'two': 'いきなり話すのは少し緊張する。\nそんなときは、チャットからはじめましょう。',
      'three': '日常会話からビジネスまで。\n使いたい言語で、あなたらしい会話を。',
      'other': 'あなたのペースで、一歩ずつ。\nHaloLangで最初の会話をはじめましょう。',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialConcern(String concern) {
    String _temp0 = intl.Intl.selectLogic(concern, {
      'mistakes': '間違えたらどうしよう…',
      'other': '言葉が出てこないかも…',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBenefit(String benefit) {
    String _temp0 = intl.Intl.selectLogic(benefit, {
      'anytime': 'いつでも、気軽に話せる',
      'pace': '自分のペースで楽しめる',
      'other': '少しずつ、話す自信につながる',
    });
    return '$_temp0';
  }

  @override
  String mockPagePosition(int page, int total) {
    return '$totalページ中$pageページ';
  }

  @override
  String get mockGetStarted => 'さっそく始める';

  @override
  String get mockLegalTitle => '利用規約・プライバシーポリシー';

  @override
  String get mockTerms => '利用規約';

  @override
  String get mockPrivacy => 'プライバシーポリシー';

  @override
  String get mockDocumentNotice => 'レイアウト確認用のサンプルです。正式な法務文書・事業者情報ではありません。';

  @override
  String get mockTermsBody =>
      '1. サービスについて\nHaloLangは、AIとのチャットや音声会話を楽しむためのアプリです。\n\n2. ご利用にあたって\nAIの応答は必ずしも正確ではありません。個人情報や秘密情報を会話に含めないでください。\n\n3. 有料プラン\n購入・解約は各ストアの手続きに従います。\n\nこのモックでは同意情報を保存しません。正式な利用条件は公開前に確認・確定します。';

  @override
  String get mockPrivacyBody =>
      '会話履歴や設定は、必要最小限の情報として取り扱います。正式なアプリでの保存先・保持期間・外部AIへの送信については、公開前に確定した文書でご案内します。\n\nこの画面モックは、入力内容を外部へ送信せず、端末への永続保存も行いません。';

  @override
  String get mockAgree => '同意して続ける';

  @override
  String get mockDisagree => '同意しない';

  @override
  String get mockInitialSettings => '初期設定';

  @override
  String get mockInitialDescription => 'あなたに合った会話をはじめるために、\n名前と言語を設定しましょう。';

  @override
  String get mockProfile => 'プロフィール設定';

  @override
  String get mockName => '名前';

  @override
  String get mockNameHint => 'ニックネームを入力';

  @override
  String get mockSampleName => 'Emma';

  @override
  String get mockLanguage => '言語';

  @override
  String get mockLanguageHint => '学習したい言語を選びます。アプリの表示言語とは別の設定です。';

  @override
  String get mockOccupation => '職業';

  @override
  String get mockOccupationStudent => '学生';

  @override
  String get mockOccupationEmployee => '会社員';

  @override
  String get mockOccupationSelfEmployed => '自営業';

  @override
  String get mockOccupationHomemaker => '主婦・主夫';

  @override
  String get mockOccupationOther => 'その他';

  @override
  String get mockMode => '会話モード';

  @override
  String get mockModeHint => '主に練習したい会話のシーンを選びます。';

  @override
  String get mockSelectionNotice => 'モックでは選択時の見た目だけを確認できます。利用権の判定や設定の保存は行いません。';

  @override
  String get mockCompleteSetup => '設定を完了してはじめる';

  @override
  String get mockSave => '保存する';

  @override
  String get mockPhoto => 'プロフィール画像を変更';

  @override
  String get mockAI => 'AI';

  @override
  String get mockMaleVoice => '男性の声';

  @override
  String get mockFemaleVoice => '女性の声';

  @override
  String get mockVoiceDescription => '選んだ言語でAIと会話を楽しめます。';

  @override
  String get mockRandomCall => 'ランダム通話';

  @override
  String get mockRandomDescription => 'おすすめの相手とすぐに通話する';

  @override
  String get mockNewChat => '新規チャット';

  @override
  String get mockToday => '今日';

  @override
  String get mockYesterday => '昨日';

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
      'greeting': 'こんにちは！今日はどんな一日でしたか？',
      'reply': 'こんにちは！今日はカフェに行きました。',
      'question': 'いいですね。何を注文しましたか？',
      'answer': 'カフェラテとチーズケーキです！',
      'other': '素敵ですね！カフェで過ごす時間はリラックスできますね。',
    });
    return '$_temp0';
  }

  @override
  String get mockMessageHint => 'メッセージを入力...';

  @override
  String get mockEmoji => 'キーボードで絵文字を入力';

  @override
  String get mockSend => '送信する';

  @override
  String get mockMore => 'その他';

  @override
  String get mockDeleteConversation => 'この会話を削除';

  @override
  String get chatDeleteConfirmation =>
      'この会話とメッセージに加え、全日付のチャット・通話の日次振り返りをすべて削除します。他の会話の振り返りも削除されます。';

  @override
  String get chatDeleteFailed =>
      '削除を完了できませんでした。アプリを開き直して確認し、会話が残っていれば再度削除してください。';

  @override
  String get chatDataSharingTitle => 'チャット内容の送信について';

  @override
  String get chatDataSharingDetail =>
      'AI の返信を生成するため、入力したメッセージと直近のチャット内容を HaloLang のサーバー経由で OpenAI へ送信します。同意は端末に保存され、重要な内容が変更された場合は改めて確認します。';

  @override
  String get chatDataSharingAccept => '同意して送信';

  @override
  String get chatPaidPlanRequired =>
      'この会話にメッセージを送信するには、スタンダードまたはプレミアムプランの利用権が必要です。履歴は引き続き閲覧できます。';

  @override
  String get mockFeedback => '会話の振り返り';

  @override
  String get mockReviewConversation => '今回の会話を振り返る';

  @override
  String get videoCallTitle => '通話中';

  @override
  String get videoCallEnded => '通話が終了しました';

  @override
  String get videoCallReturn => '戻る';

  @override
  String get videoCallCancel => 'キャンセル';

  @override
  String get videoCallStart => '通話を開始';

  @override
  String get videoCallConnecting => '接続中…';

  @override
  String get videoCallConnected => '通話中';

  @override
  String get videoCallEnd => '通話を終了';

  @override
  String get videoCallEndQuestion => '通話を終了しますか？';

  @override
  String get videoCallContinue => '続ける';

  @override
  String get videoCallMicMute => 'マイクをミュート';

  @override
  String get videoCallSendTurnAndMute => '発話を送信してミュート';

  @override
  String get videoCallMicUnmute => 'ミュート解除';

  @override
  String get videoCallSpeakerOn => 'スピーカー';

  @override
  String get videoCallSpeakerOff => '受話口';

  @override
  String get videoCallMicrophoneRationale => '音声会話のため、マイクを使用します。';

  @override
  String get videoCallRealtimeNotice =>
      '音声はOpenAI Realtime APIへ直接送られます。安全性チェックは通話と並行して行われるため、検知前にAI音声が再生される場合があります。検知時は通話を停止します。';

  @override
  String get videoCallQwenValidationNotice =>
      '検証用の通話です。マイクがオンの間、音声はPC上の検証用中継を経由して Alibaba Cloud Model Studio（Qwen Realtime、シンガポール）へ送信され、話し終わりを自動検出します。ミュートすると音声の送信を停止します。Qwenの入力文字起こしをOpenAI Moderationで検査し、合格した場合のみ応答を生成します。AIの応答テキストも再生前に検査し、合格した応答音声全体を再生します。HaloLang の中継は音声と会話内容を保存しません（各サービスでの取り扱いは各社の条件に従います）。同意は端末に保存され、重要な内容が変更された場合は再確認します。';

  @override
  String get videoCallClosedTestNotice =>
      'クローズドテストの通話です。マイクがオンの間、音声をHaloLangの中継経由でAlibaba Cloud Model Studio（Qwen Realtime、シンガポール）に送ります。入力の文字起こしとAIの応答文をOpenAI Moderationで検査し、合格した応答だけを再生します。ミュートで音声送信を停止します。同意と通話履歴は端末に保存します。';

  @override
  String get videoCallOnDeviceNotice =>
      '音声は端末内で認識・合成し、外部へ送信しません。認識したテキストは安全性検査と応答生成のため、HaloLang のサーバー経由で OpenAI へ送信されます。会話履歴は最終更新から90日間保持され、設定から削除できます。同意は端末に保存され、重要な内容が変更された場合は改めて確認します。';

  @override
  String get videoCallConsentAgree => '同意して通話を開始';

  @override
  String get videoCallTranslationUnavailable => '翻訳は現在利用できません。';

  @override
  String get videoCallMonthlyCostLimit => '今月の通話利用枠に達しました。翌月の初め（UTC）から再開できます。';

  @override
  String get videoCallConnectionFailure => '通話に接続できません。ネットワークを確認して再試行してください。';

  @override
  String get videoCallAuthorizationFailure => '通話を利用できません。利用権限を確認してください。';

  @override
  String get videoCallFeaturePaused => '通話機能は現在停止中です。再開までお待ちください。';

  @override
  String get videoCallUsageLimit => '通話の利用上限に達しました。しばらくしてから再試行してください。';

  @override
  String get videoCallCapacityBusy => '通話が混み合っています。しばらくしてから再試行してください。';

  @override
  String get videoCallUnavailable => '通話サービスを現在利用できません。';

  @override
  String get videoCallAudioFailure => '音声を開始できませんでした。マイクやスピーカーの設定を確認してください。';

  @override
  String get videoCallPermissionFailure => 'マイクを利用できないため、通話を開始できません。';

  @override
  String get videoCallPermissionPermanentlyDenied =>
      'マイクの使用が許可されていません。端末の設定で許可してください。';

  @override
  String get videoCallOpenSettings => '端末の設定を開く';

  @override
  String get videoCallSessionExpired => '通話の有効期限が切れたため、通話を終了しました。';

  @override
  String get videoCallSettingsFailure => '設定画面を開けませんでした。端末の設定からマイクを許可してください。';

  @override
  String get videoCallStopUnconfirmed => '通話の切断を確認できませんでした。';

  @override
  String get videoCallSafetyBlocked => '安全性上の問題を検知したため、通話を終了しました。';

  @override
  String get videoCallWaiting => 'AIの応答を待っています…';

  @override
  String get videoCallNoTranscript => '字幕はまだありません。';

  @override
  String get videoCallYou => 'あなた';

  @override
  String get videoCallAssistant => 'AI';

  @override
  String get mockEndCallQuestion => '通話を終了しますか？';

  @override
  String get mockEndCall => '終了する';

  @override
  String get mockContinue => '続ける';

  @override
  String get mockCallTime => '03:24';

  @override
  String get mockCallPreview => '表示サンプル · 接続・録音はしていません';

  @override
  String get mockCallOriginal => '週末は何をするのが好きですか？';

  @override
  String get mockCallTranslation => '週末は何をするのが好きですか？';

  @override
  String get mockSubtitles => '字幕';

  @override
  String get mockTranslation => '翻訳';

  @override
  String get mockUnmute => 'ミュート解除';

  @override
  String get mockMute => 'ミュート';

  @override
  String get mockSpeaker => 'スピーカー';

  @override
  String get mockCallSettings => '通話と振り返り';

  @override
  String get mockCallFeedback => '通話終了後に振り返る';

  @override
  String get mockDataManagement => 'データ管理';

  @override
  String get mockDeleteHistory => 'トーク履歴をすべて削除';

  @override
  String get mockResetProfile => 'プロフィールを初期化';

  @override
  String get mockDeleteAccount => 'サーバーアカウントを削除';

  @override
  String get mockLogin => 'ログイン';

  @override
  String get accountTitle => 'アカウント';

  @override
  String get accountDeletionLiveDetail =>
      'サーバー上のアカウント、チャットの文脈、関連データを削除します。受付後はサーバー機能を使えなくなります。この端末のプロフィールと設定は残ります。';

  @override
  String get accountDeletionConfirm => 'アカウントとサーバーデータの削除を確認しました';

  @override
  String get accountDeletionPending => '削除を受け付けました。処理には数分かかることがあります。';

  @override
  String get accountDeletionRetrying => 'サーバーで削除を再試行しています。時間をおいて状況を確認してください。';

  @override
  String get accountDeletionCompleted => 'サーバー上のアカウントと関連データを削除しました。';

  @override
  String get accountDeletionUnknown => 'この端末では削除の受付を確認できませんでした。';

  @override
  String get accountDeletionCheck => '削除状況を確認';

  @override
  String get accountDeletionClearReceipt => 'この端末の受付記録を消す';

  @override
  String get accountDeletionRecentLogin =>
      '削除するには、アカウント画面でログアウトしてから再度ログインしてください。';

  @override
  String get accountDeletionCleanupFailed =>
      '削除は受け付けましたが、この端末のログイン情報を消去できませんでした。削除状況を再確認してください。';

  @override
  String get accountDeletionOperationFailed =>
      '削除状況を確認できませんでした。少し待ってから削除状況を確認してください。';

  @override
  String get aiReportTitle => '応答を通報';

  @override
  String get aiReportDetail => '理由を選ぶと通報します。応答の識別子と理由だけが送信され、会話本文は送信されません。';

  @override
  String get aiReportHarmful => '危険・有害な内容';

  @override
  String get aiReportSexual => '性的な内容';

  @override
  String get aiReportHate => '差別・嫌がらせ';

  @override
  String get aiReportOther => 'その他';

  @override
  String get aiReportAccepted => '通報を受け付けました。';

  @override
  String get aiReportExpired => 'この応答は通報できなくなりました。';

  @override
  String get aiReportFailed => '通報を送信できませんでした。再試行してください。';

  @override
  String get accountLoginDetail => 'チャットを利用するには、ブラウザーで HaloLang にログインしてください。';

  @override
  String get accountEmail => 'メールアドレス';

  @override
  String get accountPassword => 'パスワード';

  @override
  String get accountNewPassword => '新しいパスワード';

  @override
  String get accountVerificationCode => '確認コード';

  @override
  String get accountAuthenticatorSetup => '認証アプリにこのキーを登録してください。';

  @override
  String get accountSmsMfa => 'SMS';

  @override
  String get accountEmailMfa => 'メール';

  @override
  String get accountAuthenticatorMfa => '認証アプリ';

  @override
  String get accountContinue => '続ける';

  @override
  String get accountBackToLogin => 'ログインに戻る';

  @override
  String get accountPasswordResetComplete => 'パスワードを変更しました。ログインしてください。';

  @override
  String get accountSendResetCode => '確認コードを送信';

  @override
  String get accountForgotPassword => 'パスワードをお忘れですか？';

  @override
  String get accountLogoutDetail =>
      'ログアウトすると、この端末に表示されているチャット履歴が消えます。サーバーに保存された会話データは削除されません。';

  @override
  String get accountLogout => 'ログアウト';

  @override
  String get accountOperationFailed => 'アカウントの操作を完了できませんでした。時間をおいて再試行してください。';

  @override
  String get accountFieldsRequired => '必要な項目を入力してください。';

  @override
  String get accountSessionExpired => 'ログインの有効期限が切れました。もう一度ログインしてください。';

  @override
  String get accountRevocationFailed =>
      'この端末からはログアウトしましたが、サーバー側のセッションは失効できませんでした。';

  @override
  String get chatServerDataSharingDetail =>
      'AI の返信を生成するため、HaloLang はメッセージと会話の文脈を OpenAI に送信します。直近の会話の文脈は、次の返信に使うため HaloLang のサーバーに期限付きで保存されます。同意は端末に保存され、重要な内容が変更された場合は改めて確認します。';

  @override
  String get chatServerDeleteConfirmation =>
      'この会話とメッセージを端末とサーバーの両方から削除し、全日付のチャット・通話の日次振り返りもすべて削除します。他の会話の振り返りも削除されます。';

  @override
  String get chatHistorySavedOnServer =>
      '送受信が完了したメッセージはサーバーに保存され、会話の最終更新から90日を過ぎると閲覧できなくなります。端末には保存しません。';

  @override
  String get chatHistoryLoadError => 'チャット履歴を読み込めませんでした。';

  @override
  String get chatHistoryRefresh => '履歴を更新';

  @override
  String get settingDeleteServerHistoryDetail =>
      '端末内のチャットと、このアカウントのサーバー上の全チャット履歴を削除します。プロフィール、設定、購入状態は変更されません。';

  @override
  String get settingServerHistoryDeleted => 'チャット履歴をすべて削除しました。';

  @override
  String get settingHistoryDeleteFailed => 'チャット履歴の削除を完了できませんでした。再試行してください。';

  @override
  String get settingHistoryDeleteSignIn => 'サーバーのチャット履歴を削除するには、ログインしてください。';

  @override
  String get mockRetention =>
      'サーバーの会話履歴とその振り返りは、会話の最終更新から90日を過ぎると閲覧できなくなり、その後削除されます。';

  @override
  String get mockLegalSection => 'ご利用にあたって';

  @override
  String get mockSubscription => 'サブスクリプション';

  @override
  String get mockFree => 'Free';

  @override
  String get mockStandard => 'スタンダードプラン';

  @override
  String get mockPremium => 'プレミアムプラン';

  @override
  String get mockFreeDescription => 'まずは気軽に試せる基本プランです。';

  @override
  String get mockStandardDescription => '4言語の日常・ビジネスチャットを楽しめます。';

  @override
  String get mockPremiumDescription => '4言語のチャットと音声通話を楽しめます。';

  @override
  String get subscriptionChatConditions =>
      'どのプランもログインが必要です。チャットの回数枠はありませんが、短時間にリクエストが集中した場合は一時的に制限します。';

  @override
  String get mockFreeFeatures =>
      '日本語・英語の日常テキストチャットのみ。無料チャットは利用状況に応じて一時的に制限される場合があります。';

  @override
  String get mockStandardFeatures =>
      '日本語・英語・中国語（簡体字）・韓国語の日常・ビジネスチャット。高性能モデルを利用できます。キャラクターは男性固定で、通話は利用できません。';

  @override
  String get mockPremiumFeatures =>
      '4言語の日常・ビジネスチャットと音声通話。1日最大30分、月最大930分。男性・女性のキャラクターを選べます。';

  @override
  String get mockStandardPrice => '¥1,480 / 月（表示例）';

  @override
  String get mockPremiumPrice => '¥2,680 / 月（表示例）';

  @override
  String get mockPriceNotice => '価格は検討中の案です。このサンプル画面では購入できません。';

  @override
  String get mockRecommended => 'おすすめ';

  @override
  String get mockViewDetails => '詳細を見る';

  @override
  String get mockPlanDetail => 'プラン詳細';

  @override
  String get mockContractStatus => '契約状態';

  @override
  String get mockContractUnverified => '未確認（モックでは契約情報を取得しません）';

  @override
  String get mockPurchase => '購入';

  @override
  String get subscriptionChangePlan => 'このプランに変更';

  @override
  String get mockRestore => '購入の復元';

  @override
  String get mockRenewalNotice =>
      'サブスクリプションは自動更新されます。自動更新の停止は、App Store または Google Play の定期購入設定から行います。購入の復元では端末の会話履歴は復元されません。';

  @override
  String get subscriptionManageInStore => 'ストアで定期購入を管理';

  @override
  String get subscriptionRequestRefund => 'ストアに返金を申請';

  @override
  String subscriptionExternalDestination(String url) {
    return '遷移先: $url';
  }

  @override
  String get subscriptionRefundNotice =>
      '返金の可否は購入元ストアが法令と各ストアの手続きに基づいて判断します。返金を保証するものではありません。';

  @override
  String get subscriptionDeletionNotice =>
      'アプリを削除したり端末内のデータを消去したりしても、サブスクリプションは解約されません。';

  @override
  String get subscriptionStoreOpenFailed =>
      'ページを開けませんでした。上に表示されたURLをコピーしてブラウザーで開き、定期購入の停止または返金申請の案内に従ってください。';

  @override
  String get mockCommercialLaw => '特定商取引法に基づく表記';

  @override
  String mockLegalHeading(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '販売事業者',
      'representative': '運営責任者',
      'address': '所在地',
      'contact': 'お問い合わせ先',
      'price': '販売価格',
      'payment': 'お支払い方法',
      'delivery': '提供時期',
      'cancellation': '解約（自動更新の停止）',
      'other': '返品・キャンセル',
    });
    return '$_temp0';
  }

  @override
  String mockLegalBody(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': '未確定（表示サンプル）',
      'representative': '未確定（表示サンプル）',
      'address': '未確定（表示サンプル）',
      'contact': '設定内のお問い合わせよりご連絡ください。',
      'price': 'アプリ内のサブスクリプション画面にてご確認いただけます。',
      'payment': 'AppleのApp StoreおよびGoogle Playの決済。',
      'delivery': '正式な提供条件は公開前に確定します。',
      'cancellation': 'App StoreまたはGoogle Playの定期購入設定から自動更新を停止できます。',
      'other': '各ストアの返金ルールと法務確認に基づき、公開前に確定します。',
    });
    return '$_temp0';
  }

  @override
  String get mockContact => 'お問い合わせ';

  @override
  String get mockCategory => 'カテゴリ';

  @override
  String get mockSelect => '選択してください';

  @override
  String mockContactCategory(String category) {
    String _temp0 = intl.Intl.selectLogic(category, {
      'bug': '不具合',
      'purchase': '購入・サブスクリプション',
      'account': 'アカウント・削除',
      'ai': 'AI 応答の報告',
      'other': 'その他',
    });
    return '$_temp0';
  }

  @override
  String get mockContactBody => 'お問い合わせ内容';

  @override
  String get mockContactHint => 'お問い合わせ内容をご入力ください';

  @override
  String get mockReplyEmail => '返信先メールアドレス（任意）';

  @override
  String get mockEmailHint => 'name@example.com';

  @override
  String get mockReplyHint => '未入力の場合、個別の返信はできません。';

  @override
  String get mockContactSafety =>
      'パスワード・認証トークン・購入トークンや不要な個人情報は入力しないでください。会話履歴や端末情報を自動送信することはありません。';

  @override
  String get contactAccepted => 'お問い合わせを受け付けました。';

  @override
  String get subscriptionPending => 'ストアまたはサーバーでの購入確認を待っています。';

  @override
  String get subscriptionCanceled => '購入はキャンセルされました。';

  @override
  String get subscriptionVerified => '購入を確認しました。';

  @override
  String get subscriptionUnverified => 'このアカウントで有効な購入を確認できませんでした。';

  @override
  String subscriptionMonthlyPrice(String price) {
    return '$price／月';
  }

  @override
  String get subscriptionTrialNotice =>
      '対象者には3日間の無料体験が適用されます。体験終了後は表示の月額で自動更新されます。適用資格はストアが判定します。';

  @override
  String get subscriptionRestoreWaiting => '復元結果を待っています。';

  @override
  String get subscriptionSalesPaused =>
      '有料プランの新規販売はまだ開始していません。購入済みのプランは復元できます。';

  @override
  String get feedbackConsent =>
      'このチャットに端末内で保存された直近のあなたの発言を OpenAI に送信して分析します。結果は端末に保存され、この画面またはチャットの削除で消せます。振り返りの生成には、チャットとは別の日次枠があります。';

  @override
  String get feedbackDeleteConfirmation => 'この振り返り結果を削除します。元のチャットは残ります。';

  @override
  String get feedbackInformational => 'AI による今回の会話の参考情報です。語学力全体の判定ではありません。';

  @override
  String get feedbackInsufficient => '振り返るための発言が足りません。会話を続けてから再試行してください。';

  @override
  String get feedbackPlanRequired => '振り返りの生成にはスタンダード以上のプランが必要です。';

  @override
  String get feedbackUnscored => '評価材料なし';

  @override
  String feedbackPracticeHint(String hint) {
    String _temp0 = intl.Intl.selectLogic(hint, {
      'varyVocabulary': '同じ意味を別の単語でも表現してみましょう。',
      'addReason': '理由を一言添えてみましょう。',
      'shorterSentences': '長い文を短い文に分けてみましょう。',
      'checkGrammar': '主語と動詞の関係を確認してみましょう。',
      'other': '相手にも質問を返してみましょう。',
    });
    return '$_temp0';
  }

  @override
  String get feedbackStrength => '今回見られた強み';

  @override
  String get feedbackNextStep => '次に試すこと';

  @override
  String feedbackEvidenceMessage(int messageIndex) {
    return '根拠となった発言 $messageIndex';
  }

  @override
  String feedbackEvidenceCallMessage(int sessionIndex, int messageIndex) {
    return '通話 $sessionIndex の発言 $messageIndex';
  }

  @override
  String get contactInvalid => '入力内容を確認してください。';

  @override
  String get contactFailed => '受付を確認できませんでした。入力を保持しています。同じ内容で再試行できます。';

  @override
  String get mockAccountRetention =>
      'サーバーの同期を停止します。端末内の会話履歴・設定は保持されます。このモックでは削除要求を送信しません。';

  @override
  String get mockAccountWarning =>
      'アカウントを削除してもサブスクリプションは解約されず、請求が継続する場合があります。継続課金を止めるには、App Store / Google Play で別途解約してください。削除後に有料機能を利用するには購入の再検証が必要になる場合があります。';

  @override
  String get mockManageSubscription => 'ストアの定期購入を管理';

  @override
  String get mockAccountAcknowledgement => 'サブスクリプションの解約は別途必要と理解しました';

  @override
  String get mockFeedbackDate => '2026年11月20日 10:30（サンプル）';

  @override
  String get mockFeedbackNotice =>
      'AIによる参考情報の表示サンプルです。語学力全体の判定ではありません。実際の会話分析は行っていません。';

  @override
  String mockFeedbackAxis(String axis) {
    String _temp0 = intl.Intl.selectLogic(axis, {
      'vocabulary': '語彙力',
      'structure': '文章構成力',
      'clarity': '伝わりやすさ',
      'grammar': '文法の使い方',
      'other': '自然な表現',
    });
    return '$_temp0';
  }

  @override
  String mockScore(int value) {
    return '$value / 5';
  }

  @override
  String get mockFeedbackSummary => '身近な話題について、伝えたいことを短い文で表現できていました。';

  @override
  String get mockHints => '次の会話のヒント';

  @override
  String get mockFeedbackHints =>
      '・理由を一言添えると、会話がさらに広がります。\n\n・相手にも質問を返してみましょう。';

  @override
  String get mockDeleteFeedback => 'この振り返りを削除';

  @override
  String get mockErrorTitle => '接続できませんでした';

  @override
  String get mockErrorBody => 'インターネット接続を確認して、\nもう一度お試しください。';

  @override
  String get mockRetry => '再試行';

  @override
  String get chatEmpty => 'メッセージを送信して、会話を始めましょう。';

  @override
  String get chatInputHint => 'メッセージを入力...';

  @override
  String get chatSend => 'メッセージを送信';

  @override
  String get chatRetry => '再試行';

  @override
  String get chatSending => '送信中';

  @override
  String get chatStreaming => '応答を生成中...';

  @override
  String get chatTypingIndicator => '...';

  @override
  String get chatMessageFailed => '送信に失敗しました';

  @override
  String get chatInterrupted => '応答が中断されました';

  @override
  String get chatMessageTooLong => 'メッセージは2,000文字以内で入力してください。';

  @override
  String get chatUnavailable => 'チャットサービスを利用できません。設定を確認してから再試行してください。';

  @override
  String get chatInvalidInput => 'メッセージを確認して、もう一度お試しください。';

  @override
  String get chatSafetyBlocked => '安全上の理由で応答を表示できませんでした。入力を変えてもう一度お試しください。';

  @override
  String get chatAuthenticationFailed => 'セッションを確認できませんでした。再試行してください。';

  @override
  String get chatAppCheckFailed => 'アプリの確認に失敗しました。アプリを再起動してお試しください。';

  @override
  String get chatRateLimited => 'リクエストが多すぎます。時間をおいて再試行してください。';

  @override
  String get chatQuotaExceeded => '利用上限に達しました。';

  @override
  String get chatFreeMonthlyBudget =>
      'このアカウントの今月の無料チャット枠に達しました。次の月の初め（UTC）から再開できます。';

  @override
  String get chatRequestConflict => '別の応答処理と競合しました。再試行してください。';

  @override
  String get chatTimedOut => '応答がタイムアウトしました。再試行してください。';

  @override
  String get chatServiceUnavailable => '現在サービスを利用できません。時間をおいて再試行してください。';

  @override
  String get chatNetworkError => '通信に失敗しました。ネットワークを確認して再試行してください。';

  @override
  String get chatUnknownError => 'エラーが発生しました。再試行してください。';

  @override
  String chatRetryAt(String time) {
    return '$time以降に再試行できます。';
  }

  @override
  String get chatProfileLoadError => '学習設定を読み込めませんでした。';

  @override
  String get chatListEmpty => '会話はまだありません。新しいチャットを始めましょう。';

  @override
  String get chatListNoMatches => 'この条件に一致する会話はありません。';

  @override
  String get chatListNoMessages => 'メッセージはまだありません';

  @override
  String get chatConversationUnavailable => 'この会話は履歴から開けません。';

  @override
  String get chatNotSaved => '会話はアプリ起動中のみ保持され、端末には保存されません。アプリを終了すると消去されます。';

  @override
  String get occupationSelectNotice =>
      '任意です。有料プランのビジネス会話で職業別の場面を練習するときだけ、職業の種類をサーバーへ送信します。';

  @override
  String get chatScenarioPick => '場面を選ぶ';

  @override
  String get chatScenarioPickerTitle => '練習する業務場面';

  @override
  String get chatScenarioRandom => 'おまかせ';

  @override
  String get chatScenarioNone => '通常の会話';

  @override
  String chatScenarioCounterpart(String role) {
    return '相手役：$role';
  }

  @override
  String chatScenarioGoal(String goal) {
    return '目標：$goal';
  }

  @override
  String get chatScenarioDisclaimer => 'AI は架空の相手役です。専門的な助言は行いません。';

  @override
  String get chatScenarioNoticeTitle => '業務場面の練習について';

  @override
  String get chatScenarioNoticeDetail =>
      'この会話では、あなたの職業に合わせた架空の業務場面で練習します。実在の顧客・同僚の情報、社外秘の情報、個人情報は入力せず、架空の内容に置き換えてください。AI は専門的な判断や助言を行いません。練習した場面と語彙の使用状況は学習記録として保存され、設定からいつでも削除できます。';

  @override
  String get chatScenarioNoticeAccept => '確認しました';

  @override
  String get settingLearningRecords => '学習記録';

  @override
  String get learningRecordsTitle => '学習記録';

  @override
  String get learningRecordsDescription =>
      'Standard / Premium の職業別シナリオ チャットで練習した場面、語彙、フィードバックのヒント回数を記録します。Free プランでは新たに記録されませんが、既存の記録は閲覧・削除できます。会話の本文は保存しません。記録は最後の利用から180日で自動的に削除されます。トーク履歴を削除しても学習記録は削除されないため、ここから削除してください。';

  @override
  String get learningRecordsEmpty =>
      '学習記録はまだありません。ビジネス会話で職業別の場面を選んで練習すると、ここに記録されます。';

  @override
  String get learningRecordsLoadFailed => '学習記録を読み込めませんでした。';

  @override
  String get learningRecordsRetry => '再試行';

  @override
  String learningRecordsPracticedScenes(int count, int total) {
    return '練習した場面 $count / $total';
  }

  @override
  String get learningRecordsHints => 'フィードバックのヒント';

  @override
  String learningRecordsHintCount(int count) {
    return '$count回';
  }

  @override
  String learningRecordsLastUsed(String date) {
    return '最終利用：$date';
  }

  @override
  String get learningRecordsNone => 'まだありません';

  @override
  String get learningRecordsCatalogUnavailable => '場面・語彙の名前を読み込めませんでした。';

  @override
  String get learningRecordsDelete => 'この記録を削除';

  @override
  String get learningRecordsDeleteAll => 'すべて削除';

  @override
  String get learningRecordsDeleteTitle => 'この学習記録を削除しますか？';

  @override
  String learningRecordsDeleteDetail(String target) {
    return '「$target」の学習記録を削除します。会話履歴は削除されません。';
  }

  @override
  String get learningRecordsDeleteConfirm => '削除';

  @override
  String get learningRecordsDeleteFailed => '削除できませんでした。時間をおいて再度お試しください。';

  @override
  String get chatScenarioNotAvailable =>
      'この場面はご利用のプランでは使えません。プランを確認するか、通常の会話で続けてください。';

  @override
  String learningRecordsRecordTarget(String occupation, String language) {
    return '$occupation・$language';
  }

  @override
  String get learningRecordsVocabulary => '語彙';

  @override
  String get learningRecordsVocabularyUsed => '使えた';

  @override
  String get learningRecordsVocabularyPresented => '提示済み・未使用';

  @override
  String get learningRecordsDeleteAllTitle => 'すべての学習記録を削除しますか？';

  @override
  String get learningRecordsDeleteAllDetail => 'この操作は取り消せません。会話履歴は削除されません。';

  @override
  String get learningRecordsDeleted => '学習記録を削除しました。';

  @override
  String get learningRecordsRateLimited => '操作が集中しています。しばらく待ってから再度お試しください。';

  @override
  String get occupationNotSelected => '選択しない';

  @override
  String get externalAiConsentTitle => '外部AIによる処理について';

  @override
  String get externalAiConsentDraftNotice => '開発用の暫定文書です。正式版の公開時には改めて同意を確認します。';

  @override
  String get externalAiConsentIntro =>
      'HaloLangのAI会話機能は、入力した内容を外部のAIサービスへ送信して処理します。HaloLangは送信内容を学習や品質改善に利用しません。外部のAIサービスでの取扱いは、プライバシーポリシーをご確認ください。';

  @override
  String get externalAiConsentSessionNotice => '同意した後も、アプリが再起動されると改めて同意を確認します。';

  @override
  String get externalAiConsentChatTitle => 'チャット';

  @override
  String get externalAiConsentChatBody =>
      'チャット本文と会話の文脈を、HaloLangのサーバー経由でOpenAIへ一時的に送信し、安全性の確認と応答の生成に使用します。';

  @override
  String get externalAiConsentCallTitle => '音声通話（提供時）';

  @override
  String get externalAiConsentCallBody =>
      'マイク音声をAWS上の中継を経由してQwen Realtimeへ送信し、音声認識・応答生成・音声合成に使用します。文字起こしとAIの応答は、OpenAIで安全性を確認します。カメラ映像は送信しません。';

  @override
  String get externalAiConsentFeedbackTitle => '会話の振り返り';

  @override
  String get externalAiConsentFeedbackBody =>
      '振り返りを作成するとき、会話の発話テキストをHaloLangのサーバー経由でOpenAIへ一時的に送信し、安全性の確認と振り返りの生成に使用します。';

  @override
  String get externalAiConsentHandlingTitle => '保存と保持';

  @override
  String get externalAiConsentHandlingBody =>
      '会話本文はHaloLangのサーバーに履歴として保存しません。外部のAIサービスは、不正利用の監視などのため一定期間データを保持する場合があります。詳しくはプライバシーポリシーをご確認ください。';

  @override
  String get externalAiConsentDeclineTitle => '同意しない場合';

  @override
  String get externalAiConsentDeclineBody =>
      '同意しなくてもアプリは利用できますが、チャット・音声通話・振り返りなどAIを使う機能は利用できません。これらの機能を開始するときに、あらためて同意できます。';

  @override
  String get externalAiConsentAccept => '同意する';

  @override
  String get externalAiConsentDecline => '同意しないで進む';

  @override
  String get externalAiConsentClose => '同意しないで戻る';

  @override
  String get externalAiConsentSaveFailed => '回答を保存できませんでした。もう一度お試しください。';

  @override
  String get externalAiConsentOpen => '外部AI処理の説明を確認する';

  @override
  String get settingExternalAiConsent => '外部AI処理の同意';

  @override
  String get externalAiConsentSettingsTitle => '外部AI処理の同意';

  @override
  String get externalAiConsentSettingsDescription =>
      'この画面で外部AI処理への同意を確認・撤回できます。撤回すると、今後のチャット・通話・振り返りなどの外部AI送信を停止します。すでに送信した内容は回収できない場合があります。端末内の会話履歴や振り返り結果は保持され、個別削除または保存期限に従って消去されます。';

  @override
  String get externalAiConsentStatusHeading => '現在の同意状態';

  @override
  String get externalAiConsentStatusAccepted => '同意済み';

  @override
  String get externalAiConsentStatusDeclined => '同意していません';

  @override
  String get externalAiConsentStatusNotAnswered => '未回答';

  @override
  String get externalAiConsentStatusReconsentRequired =>
      '外部AI処理への同意を再確認してください。';

  @override
  String get externalAiConsentSettingsLoadFailed =>
      '同意状態を確認できませんでした。再試行してください。状態を確認できない場合、外部AIへの送信は許可されません。';

  @override
  String get externalAiConsentSettingsRetry => '状態を再確認';

  @override
  String get externalAiConsentWithdraw => '外部AIへの同意を撤回する';

  @override
  String get externalAiConsentWithdrawn => '同意を撤回しました。今後の外部AI送信は停止されます。';

  @override
  String get chatExternalAiConsentRequired => 'チャットを使うには、外部AIによる処理への同意が必要です。';

  @override
  String get videoCallExternalAiConsentRequired =>
      '通話を使うには、外部AIによる処理への同意が必要です。';
}
