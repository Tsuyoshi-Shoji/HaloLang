import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_en.dart';
import 'app_localizations_ja.dart';
import 'app_localizations_ko.dart';
import 'app_localizations_zh.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'l10n/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('en'),
    Locale('ja'),
    Locale('ko'),
    Locale('zh'),
    Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans'),
  ];

  /// メール専用窓口の用途と送付禁止事項
  ///
  /// In ja, this message translates to:
  /// **'お問い合わせや個人情報の請求方法については、以下のアドレスに日本語でご連絡ください。会話本文、音声、購入証明、請求コード、端末ID、パスワード、認証情報は送らないでください。メールの送信だけでは本人確認や削除は完了しません。'**
  String get supportEmailInstructions;

  /// 問い合わせと個人情報請求の画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'お問い合わせ・個人情報の請求'**
  String get privacyRequestTitle;

  /// 問い合わせと請求コードの案内
  ///
  /// In ja, this message translates to:
  /// **'お問い合わせは外部フォームで受け付けます。フォーム・案内・返信は日本語のみです。個人情報の請求はコードなしでも送れます。端末のサーバー記録の照合にはコード発行後、フォーム送信とこの端末での確認が必要です。'**
  String get privacyRequestInstructions;

  /// 外部問い合わせフォームを開く
  ///
  /// In ja, this message translates to:
  /// **'問い合わせフォームを開く'**
  String get privacyRequestOpenForm;

  /// 個人情報請求コードを発行する
  ///
  /// In ja, this message translates to:
  /// **'請求コードを発行'**
  String get privacyRequestIssueCode;

  /// 一度だけ表示するコードの使用方法
  ///
  /// In ja, this message translates to:
  /// **'コードは今だけ表示されます。フォームに入力してから、この端末で受付番号とコードを確認してください。'**
  String get privacyRequestCodeInstructions;

  /// 問い合わせ受付番号
  ///
  /// In ja, this message translates to:
  /// **'受付番号'**
  String get privacyRequestCaseNumber;

  /// 個人情報請求コード
  ///
  /// In ja, this message translates to:
  /// **'請求コード'**
  String get privacyRequestCode;

  /// 発行元端末から請求を確認する
  ///
  /// In ja, this message translates to:
  /// **'この端末で確認'**
  String get privacyRequestConfirm;

  /// 端末確認の完了表示
  ///
  /// In ja, this message translates to:
  /// **'端末の確認が完了しました。請求の処理はまだ完了していません。'**
  String get privacyRequestConfirmed;

  /// 請求確認の入力エラー
  ///
  /// In ja, this message translates to:
  /// **'受付番号と請求コードを確認してください。'**
  String get privacyRequestInvalid;

  /// 端末認証エラー
  ///
  /// In ja, this message translates to:
  /// **'端末を確認できませんでした。時間をおいて再試行してください。'**
  String get privacyRequestAuthentication;

  /// 請求コードの発行制限
  ///
  /// In ja, this message translates to:
  /// **'発行回数の上限に達しました。時間をおいて再試行してください。'**
  String get privacyRequestRateLimited;

  /// 請求確認の競合エラー
  ///
  /// In ja, this message translates to:
  /// **'処理が競合しました。入力内容を確認してください。'**
  String get privacyRequestConflict;

  /// 問い合わせ機能またはブラウザー起動の障害
  ///
  /// In ja, this message translates to:
  /// **'利用できません。時間をおいて再試行してください。'**
  String get privacyRequestUnavailable;

  /// 職業選択：一般事務・営業事務
  ///
  /// In ja, this message translates to:
  /// **'会社員（一般事務・営業事務）'**
  String get occupationOfficeWorker;

  /// 職業選択：営業
  ///
  /// In ja, this message translates to:
  /// **'営業'**
  String get occupationSales;

  /// 職業選択：ITエンジニア
  ///
  /// In ja, this message translates to:
  /// **'ITエンジニア'**
  String get occupationSoftwareEngineer;

  /// 職業選択：ホテル・接客業
  ///
  /// In ja, this message translates to:
  /// **'ホテル・接客業'**
  String get occupationHospitality;

  /// 職業選択：販売員
  ///
  /// In ja, this message translates to:
  /// **'販売員'**
  String get occupationRetail;

  /// 職業選択：飲食店スタッフ
  ///
  /// In ja, this message translates to:
  /// **'飲食店スタッフ'**
  String get occupationFoodService;

  /// 職業選択：看護・介護職
  ///
  /// In ja, this message translates to:
  /// **'看護・介護職'**
  String get occupationNurseCaregiver;

  /// 職業選択：学生・就職活動
  ///
  /// In ja, this message translates to:
  /// **'学生・就職活動'**
  String get occupationStudentJobSeeker;

  /// 職業選択：管理職
  ///
  /// In ja, this message translates to:
  /// **'管理職'**
  String get occupationManager;

  /// 職業選択：マーケティング・広報
  ///
  /// In ja, this message translates to:
  /// **'マーケティング・広報'**
  String get occupationMarketing;

  /// 職業選択：カスタマーサポート
  ///
  /// In ja, this message translates to:
  /// **'カスタマーサポート'**
  String get occupationCustomerSupport;

  /// 職業選択：デザイナー
  ///
  /// In ja, this message translates to:
  /// **'デザイナー'**
  String get occupationDesigner;

  /// 職業選択：教員・講師
  ///
  /// In ja, this message translates to:
  /// **'教員・講師'**
  String get occupationTeacher;

  /// 職業選択：物流・貿易
  ///
  /// In ja, this message translates to:
  /// **'物流・貿易'**
  String get occupationLogistics;

  /// 職業選択：観光ガイド・旅行業
  ///
  /// In ja, this message translates to:
  /// **'観光ガイド・旅行業'**
  String get occupationTourismGuide;

  /// 職業選択：研究職
  ///
  /// In ja, this message translates to:
  /// **'研究職'**
  String get occupationResearcher;

  /// 職業選択：官公庁・公務員
  ///
  /// In ja, this message translates to:
  /// **'官公庁・公務員（外交官・海外勤務含む）'**
  String get occupationGovernmentPublicService;

  /// 職業選択：該当する職業がない
  ///
  /// In ja, this message translates to:
  /// **'該当なし'**
  String get occupationNone;

  /// 本体のリリース版で同梱文書が未承認のため起動できない場合
  ///
  /// In ja, this message translates to:
  /// **'利用規約とプライバシーポリシーはまだ正式に承認されていません。この版の HaloLang はご利用いただけません。'**
  String get legalReleaseUnavailable;

  /// 一覧の声は利用可能な候補として確認されていないことを示す
  ///
  /// In ja, this message translates to:
  /// **'声の種類の表示例（提供状況は未確認）'**
  String get callListVoiceExamples;

  /// 通話一覧でプロフィールを取得できない場合
  ///
  /// In ja, this message translates to:
  /// **'プロフィールを読み込めませんでした。設定を確認するか、再試行してください。'**
  String get callListProfileError;

  /// 通話一覧で利用権が不明な場合
  ///
  /// In ja, this message translates to:
  /// **'利用権を確認できません。通話は開始できません。再試行してください。'**
  String get callListEntitlementError;

  /// 通話一覧でビジネス会話が利用権の対象外の場合
  ///
  /// In ja, this message translates to:
  /// **'ビジネス会話はスタンダードまたはプレミアムの対象です。'**
  String get callListPremiumRequired;

  /// Freeプランでの通話制限
  ///
  /// In ja, this message translates to:
  /// **'通話はプレミアムプランで利用できます。'**
  String get callListFreeRestriction;

  /// 声の提供状況が未対応のため通話を開始できない案内
  ///
  /// In ja, this message translates to:
  /// **'声の提供状況を確認できないため、通話はまだ開始できません。'**
  String get callListAvailabilityUnavailable;

  /// 通話一覧からプロフィール設定を開く
  ///
  /// In ja, this message translates to:
  /// **'プロフィール設定を確認'**
  String get callListOpenSettings;

  /// 問い合わせ・削除は画面のみであることの案内
  ///
  /// In ja, this message translates to:
  /// **'画面のみの表示です。送信・削除はまだできません。'**
  String get settingPreviewNotice;

  /// 任意のプロフィール項目が未設定のときの表示
  ///
  /// In ja, this message translates to:
  /// **'未設定'**
  String get settingNotSet;

  /// 職業の任意入力と端末内保存、サーバー送信条件の案内
  ///
  /// In ja, this message translates to:
  /// **'職業は任意です。端末に保存します。職業別シナリオを使うときだけ職業の種類をサーバーへ送信します。'**
  String get settingPersonalDetailsNotice;

  /// 通話設定は保存されるが機能は未実装であることの案内
  ///
  /// In ja, this message translates to:
  /// **'通話の字幕・翻訳と、通話後の振り返り設定を変更できます。'**
  String get settingCallFeaturesUnavailable;

  /// 通話フィードバックの発話テキストの一時収集、送信先、結果の保存と削除の説明
  ///
  /// In ja, this message translates to:
  /// **'オンにすると、字幕の設定にかかわらず、通話中のあなたの確定した発話テキストを端末のメモリに一時保持します。通話終了後にOpenAIへ送って振り返りを生成し、結果のみ端末に保存します。分析用の発話は保存しません。オフにすると分析用の一時入力を破棄します。結果は履歴から削除できます。'**
  String get settingFeedbackExplanation;

  /// 通話後の振り返り設定を有効にする確認ボタン
  ///
  /// In ja, this message translates to:
  /// **'設定をオンにする'**
  String get settingFeedbackEnable;

  /// 履歴削除の確認内容
  ///
  /// In ja, this message translates to:
  /// **'端末内の会話・メッセージ・振り返りをすべて削除します。プロフィールや購入状態は削除されません。'**
  String get settingDeleteHistoryDetail;

  /// 起動中に保持するチャット履歴の全削除の確認文
  ///
  /// In ja, this message translates to:
  /// **'このアプリの起動中に保持しているチャットとメッセージをすべて削除します。プロフィール、設定、購入状態は変更されません。'**
  String get settingDeleteSessionHistoryDetail;

  /// 全チャット履歴の削除を確定するボタン
  ///
  /// In ja, this message translates to:
  /// **'削除する'**
  String get settingDeleteHistoryConfirm;

  /// 起動中に保持するチャット履歴の全削除の完了通知
  ///
  /// In ja, this message translates to:
  /// **'起動中のチャット履歴をすべて削除しました。'**
  String get settingSessionHistoryDeleted;

  /// プロフィール初期化の確認内容
  ///
  /// In ja, this message translates to:
  /// **'表示名・画像・学習言語・会話モードを初期化します。会話履歴やストア契約は削除されません。'**
  String get settingResetProfileDetail;

  /// サーバーアカウント削除時に端末データは保持されることの説明
  ///
  /// In ja, this message translates to:
  /// **'サーバーの同期を停止します。端末内の会話履歴・設定は保持されます。'**
  String get settingAccountRetention;

  /// プロフィール写真を撮影する
  ///
  /// In ja, this message translates to:
  /// **'写真を撮る'**
  String get settingPhotoCamera;

  /// ライブラリからプロフィール写真を選ぶ
  ///
  /// In ja, this message translates to:
  /// **'写真を選ぶ'**
  String get settingPhotoLibrary;

  /// プロフィール写真を削除する
  ///
  /// In ja, this message translates to:
  /// **'画像を削除'**
  String get settingPhotoRemove;

  /// 画像選択または処理失敗時の案内
  ///
  /// In ja, this message translates to:
  /// **'画像を読み込めませんでした。JPEGまたはPNGを選び直してください（10 MiB・1600万画素以下）。'**
  String get settingPhotoError;

  /// 画像取得または一時ファイル処理に失敗した場合の案内
  ///
  /// In ja, this message translates to:
  /// **'画像を選択できませんでした。端末の権限設定や空き容量を確認してください。'**
  String get settingPhotoAccessError;

  /// カメラ起動前の利用目的
  ///
  /// In ja, this message translates to:
  /// **'プロフィール画像の撮影にカメラを使用します。'**
  String get settingCameraExplanation;

  /// 未実装の設定機能の案内
  ///
  /// In ja, this message translates to:
  /// **'この機能はまだ利用できません。'**
  String get settingUnavailable;

  /// プロフィールの未保存変更の破棄確認
  ///
  /// In ja, this message translates to:
  /// **'保存していない変更を破棄しますか？'**
  String get settingDiscardChanges;

  /// 未保存の変更を破棄する
  ///
  /// In ja, this message translates to:
  /// **'破棄する'**
  String get settingDiscard;

  /// 初回起動フローの保存処理中
  ///
  /// In ja, this message translates to:
  /// **'保存中…'**
  String get startupSaving;

  /// 読み込みや確認を再試行するボタン
  ///
  /// In ja, this message translates to:
  /// **'再試行'**
  String get startupRetry;

  /// 案内ダイアログを閉じるボタン
  ///
  /// In ja, this message translates to:
  /// **'閉じる'**
  String get startupClose;

  /// 起動時の読み込み失敗。完了済みと推測せず再試行を案内する
  ///
  /// In ja, this message translates to:
  /// **'保存状態を読み込めませんでした。データは変更していません。端末をロック解除してから再試行してください。'**
  String get startupLoadError;

  /// 保存失敗時、入力を保持して次画面へ進まない案内
  ///
  /// In ja, this message translates to:
  /// **'保存できませんでした。この画面でもう一度操作してください。'**
  String get startupSaveError;

  /// 正式な法務文書ではない旨の明示
  ///
  /// In ja, this message translates to:
  /// **'開発用の暫定文書です。正式版の公開時には改めて同意を確認します。'**
  String get termsDraftNotice;

  /// 利用規約またはプライバシーポリシーが空または読み込み失敗
  ///
  /// In ja, this message translates to:
  /// **'文書を読み込めませんでした。全文を確認できるまで同意できません。'**
  String get termsLoadError;

  /// 強制終了しないiOSとWebでの非同意時の案内
  ///
  /// In ja, this message translates to:
  /// **'同意していないため、利用は開始されません。アプリを閉じてください。'**
  String get termsDeclined;

  /// 表示名のUnicode code points数と禁止文字の入力エラー
  ///
  /// In ja, this message translates to:
  /// **'名前は前後の空白を除いて1〜32文字で入力してください。改行・制御文字は使えません。'**
  String get initialSettingsNameError;

  /// 利用権取得失敗をFreeと扱わず基本設定のみ利用可能と案内
  ///
  /// In ja, this message translates to:
  /// **'利用権を確認できません。日本語・英語の日常会話をローカル設定として保存できます。有料対象は確認後に選択できます。現在のプランが変更されたわけではありません。'**
  String get initialSettingsEntitlementUnknown;

  /// 利用権を再取得している状態
  ///
  /// In ja, this message translates to:
  /// **'利用権を確認中…'**
  String get initialSettingsChecking;

  /// 未確認または対象外の設定を保存しない案内
  ///
  /// In ja, this message translates to:
  /// **'この選択には対応する利用権の確認が必要です。利用可能な言語・会話モードを選び直してください。'**
  String get initialSettingsSelectionUnavailable;

  /// ホーム以降の未実装機能を成功扱いしない案内
  ///
  /// In ja, this message translates to:
  /// **'この機能はまだ利用できません。AI会話・通話・購入は提供していません。'**
  String get homeUnavailable;

  /// アプリ名
  ///
  /// In ja, this message translates to:
  /// **'HaloLang'**
  String get appTitle;

  /// ホーム画面の見出し
  ///
  /// In ja, this message translates to:
  /// **'AI と話して外国語を練習しよう'**
  String get homeGreeting;

  /// モック専用の表示であることを示すバナー
  ///
  /// In ja, this message translates to:
  /// **'画面モック · 通信／保存は行いません'**
  String get mockPreview;

  /// 学習言語とは別のモック表示言語切り替え
  ///
  /// In ja, this message translates to:
  /// **'プレビューの表示言語'**
  String get mockPreviewLanguage;

  /// モックの全画面を開くメニュー
  ///
  /// In ja, this message translates to:
  /// **'画面一覧'**
  String get mockScreenList;

  /// 未実装の操作を成功扱いせず通知する文言
  ///
  /// In ja, this message translates to:
  /// **'画面モックのため、送信・保存・購入・削除や端末機能の操作は行いません。'**
  String get mockNoAction;

  /// 戻るボタン
  ///
  /// In ja, this message translates to:
  /// **'戻る'**
  String get mockBack;

  /// ホーム画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'ホーム'**
  String get mockHome;

  /// チャット一覧とナビゲーション
  ///
  /// In ja, this message translates to:
  /// **'チャット'**
  String get mockChat;

  /// 通話一覧とナビゲーション
  ///
  /// In ja, this message translates to:
  /// **'通話'**
  String get mockCalls;

  /// 日別のチャット・通話フィードバックを確認するカレンダー画面
  ///
  /// In ja, this message translates to:
  /// **'学習カレンダー'**
  String get calendarTitle;

  /// ボトムナビゲーションのカレンダー項目
  ///
  /// In ja, this message translates to:
  /// **'カレンダー'**
  String get calendarNavigationLabel;

  /// カレンダーを前月に移動するボタン
  ///
  /// In ja, this message translates to:
  /// **'前の月'**
  String get calendarPreviousMonth;

  /// カレンダーを翌月に移動するボタン
  ///
  /// In ja, this message translates to:
  /// **'次の月'**
  String get calendarNextMonth;

  /// 選択日のチャットフィードバック見出し
  ///
  /// In ja, this message translates to:
  /// **'チャット'**
  String get calendarChatHeading;

  /// 選択日の通話フィードバック見出し
  ///
  /// In ja, this message translates to:
  /// **'通話'**
  String get calendarCallHeading;

  /// 選択日にフィードバックがない場合の案内
  ///
  /// In ja, this message translates to:
  /// **'この日のフィードバックはまだありません。'**
  String get calendarNoFeedback;

  /// 選択日のチャットをまとめたフィードバックを生成する操作
  ///
  /// In ja, this message translates to:
  /// **'チャットの振り返りを更新'**
  String get calendarGenerateChatFeedback;

  /// 日別チャットフィードバック生成前の明示確認
  ///
  /// In ja, this message translates to:
  /// **'この日のチャットで送信した、端末に保存されている直近のあなたの発言を OpenAI に送信し、フィードバックを生成します。結果は端末に保存され、この画面で削除できます。'**
  String get calendarChatFeedbackConsent;

  /// 選択した種類の日別フィードバックを削除する操作
  ///
  /// In ja, this message translates to:
  /// **'この日のフィードバックを削除'**
  String get calendarDeleteFeedback;

  /// 日別フィードバック削除の確認
  ///
  /// In ja, this message translates to:
  /// **'この日のフィードバック結果だけを削除します。会話履歴は削除されません。'**
  String get calendarDeleteFeedbackConfirmation;

  /// カレンダーAPIが利用できない場合の案内
  ///
  /// In ja, this message translates to:
  /// **'カレンダーのフィードバックを読み込めませんでした。'**
  String get calendarUnavailable;

  /// 通話後のフィードバック送信に失敗した場合の案内
  ///
  /// In ja, this message translates to:
  /// **'通話フィードバックを保存できませんでした。通話画面で再試行してください。'**
  String get calendarCallFeedbackFailed;

  /// 終了した通話のフィードバックに必要な発話が不足した場合
  ///
  /// In ja, this message translates to:
  /// **'通話の発言が足りないため、振り返りを作成できませんでした。'**
  String get callFeedbackInsufficient;

  /// 設定画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'設定'**
  String get mockSettings;

  /// 画面一覧のスプラッシュ項目
  ///
  /// In ja, this message translates to:
  /// **'スプラッシュ'**
  String get mockSplash;

  /// ホームの歓迎見出し
  ///
  /// In ja, this message translates to:
  /// **'ようこそ！'**
  String get mockWelcome;

  /// ホームの案内
  ///
  /// In ja, this message translates to:
  /// **'チャットや通話で\n会話の練習をはじめましょう。'**
  String get mockHomeDescription;

  /// ホーム画面で会話設定について補足する注記
  ///
  /// In ja, this message translates to:
  /// **'設定されている言語、会話モードで開始されます'**
  String get mockHomeSettingsNote;

  /// チャット開始カード
  ///
  /// In ja, this message translates to:
  /// **'チャットで話す'**
  String get mockStartChat;

  /// 通話開始カード
  ///
  /// In ja, this message translates to:
  /// **'通話で話す'**
  String get mockStartCall;

  /// チャットカードの説明
  ///
  /// In ja, this message translates to:
  /// **'メッセージで\n気軽に会話練習'**
  String get mockChatDescription;

  /// 通話カードの説明
  ///
  /// In ja, this message translates to:
  /// **'音声で\n実践的に会話練習'**
  String get mockCallDescription;

  /// 日本語の選択肢
  ///
  /// In ja, this message translates to:
  /// **'日本語'**
  String get mockJapanese;

  /// 英語の選択肢
  ///
  /// In ja, this message translates to:
  /// **'English'**
  String get mockEnglish;

  /// 簡体字中国語の選択肢
  ///
  /// In ja, this message translates to:
  /// **'中文'**
  String get mockChinese;

  /// 韓国語の選択肢
  ///
  /// In ja, this message translates to:
  /// **'한국어'**
  String get mockKorean;

  /// 日常会話モード
  ///
  /// In ja, this message translates to:
  /// **'日常会話'**
  String get mockDaily;

  /// ビジネス会話モード
  ///
  /// In ja, this message translates to:
  /// **'ビジネス会話'**
  String get mockBusiness;

  /// チャット一覧の全件フィルター
  ///
  /// In ja, this message translates to:
  /// **'すべて'**
  String get mockAll;

  /// チュートリアル項目
  ///
  /// In ja, this message translates to:
  /// **'チュートリアル'**
  String get mockTutorial;

  /// チュートリアル4ページの見出し
  ///
  /// In ja, this message translates to:
  /// **'{page, select, one{AIと気軽に\n外国語で会話} two{まずは、\n気軽なメッセージから。} three{4つの言語で\n会話を楽しもう} other{今はまだ、うまく話せなくても\n大丈夫。}}'**
  String mockTutorialTitle(String page);

  /// チュートリアル4ページの説明
  ///
  /// In ja, this message translates to:
  /// **'{page, select, one{あなたの会話相手はAI。\nいつでも、気負わず会話を楽しめます。} two{いきなり話すのは少し緊張する。\nそんなときは、チャットからはじめましょう。} three{日常会話からビジネスまで。\n使いたい言語で、あなたらしい会話を。} other{あなたのペースで、一歩ずつ。\nHaloLangで最初の会話をはじめましょう。}}'**
  String mockTutorialBody(String page);

  /// チュートリアル最終ページの不安を表す吹き出し
  ///
  /// In ja, this message translates to:
  /// **'{concern, select, mistakes{間違えたらどうしよう…} other{言葉が出てこないかも…}}'**
  String mockTutorialConcern(String concern);

  /// チュートリアル最終ページの安心感を伝える項目
  ///
  /// In ja, this message translates to:
  /// **'{benefit, select, anytime{いつでも、気軽に話せる} pace{自分のペースで楽しめる} other{少しずつ、話す自信につながる}}'**
  String mockTutorialBenefit(String benefit);

  /// ページインジケータの読み上げ
  ///
  /// In ja, this message translates to:
  /// **'{total}ページ中{page}ページ'**
  String mockPagePosition(int page, int total);

  /// チュートリアル最終ページのボタン
  ///
  /// In ja, this message translates to:
  /// **'さっそく始める'**
  String get mockGetStarted;

  /// 規約画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'利用規約・プライバシーポリシー'**
  String get mockLegalTitle;

  /// 利用規約の見出し
  ///
  /// In ja, this message translates to:
  /// **'利用規約'**
  String get mockTerms;

  /// プライバシーポリシーの見出し
  ///
  /// In ja, this message translates to:
  /// **'プライバシーポリシー'**
  String get mockPrivacy;

  /// 法務文書を本番文書と誤認させない注意
  ///
  /// In ja, this message translates to:
  /// **'レイアウト確認用のサンプルです。正式な法務文書・事業者情報ではありません。'**
  String get mockDocumentNotice;

  /// モック用の規約サンプル
  ///
  /// In ja, this message translates to:
  /// **'1. サービスについて\nHaloLangは、AIとのチャットや音声会話を楽しむためのアプリです。\n\n2. ご利用にあたって\nAIの応答は必ずしも正確ではありません。個人情報や秘密情報を会話に含めないでください。\n\n3. 有料プラン\n購入・解約は各ストアの手続きに従います。\n\nこのモックでは同意情報を保存しません。正式な利用条件は公開前に確認・確定します。'**
  String get mockTermsBody;

  /// モック用のプライバシー説明
  ///
  /// In ja, this message translates to:
  /// **'会話履歴や設定は、必要最小限の情報として取り扱います。正式なアプリでの保存先・保持期間・外部AIへの送信については、公開前に確定した文書でご案内します。\n\nこの画面モックは、入力内容を外部へ送信せず、端末への永続保存も行いません。'**
  String get mockPrivacyBody;

  /// 規約から初期設定へのモック遷移
  ///
  /// In ja, this message translates to:
  /// **'同意して続ける'**
  String get mockAgree;

  /// 規約の非同意ボタン
  ///
  /// In ja, this message translates to:
  /// **'同意しない'**
  String get mockDisagree;

  /// 初期設定画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'初期設定'**
  String get mockInitialSettings;

  /// 初期設定の説明
  ///
  /// In ja, this message translates to:
  /// **'あなたに合った会話をはじめるために、\n名前と言語を設定しましょう。'**
  String get mockInitialDescription;

  /// プロフィール編集の見出し
  ///
  /// In ja, this message translates to:
  /// **'プロフィール設定'**
  String get mockProfile;

  /// 表示名入力項目
  ///
  /// In ja, this message translates to:
  /// **'名前'**
  String get mockName;

  /// 名前入力の例
  ///
  /// In ja, this message translates to:
  /// **'ニックネームを入力'**
  String get mockNameHint;

  /// 架空の利用者表示名
  ///
  /// In ja, this message translates to:
  /// **'Emma'**
  String get mockSampleName;

  /// 学習言語の項目名
  ///
  /// In ja, this message translates to:
  /// **'言語'**
  String get mockLanguage;

  /// 学習言語と表示言語の区別
  ///
  /// In ja, this message translates to:
  /// **'学習したい言語を選びます。アプリの表示言語とは別の設定です。'**
  String get mockLanguageHint;

  /// プロフィールの職業項目
  ///
  /// In ja, this message translates to:
  /// **'職業'**
  String get mockOccupation;

  /// 職業の選択肢
  ///
  /// In ja, this message translates to:
  /// **'学生'**
  String get mockOccupationStudent;

  /// 職業の選択肢
  ///
  /// In ja, this message translates to:
  /// **'会社員'**
  String get mockOccupationEmployee;

  /// 職業の選択肢
  ///
  /// In ja, this message translates to:
  /// **'自営業'**
  String get mockOccupationSelfEmployed;

  /// 職業の選択肢
  ///
  /// In ja, this message translates to:
  /// **'主婦・主夫'**
  String get mockOccupationHomemaker;

  /// 職業の選択肢
  ///
  /// In ja, this message translates to:
  /// **'その他'**
  String get mockOccupationOther;

  /// 会話モードの項目名
  ///
  /// In ja, this message translates to:
  /// **'会話モード'**
  String get mockMode;

  /// 会話モードの説明
  ///
  /// In ja, this message translates to:
  /// **'主に練習したい会話のシーンを選びます。'**
  String get mockModeHint;

  /// UI操作のみのモックであることを明記
  ///
  /// In ja, this message translates to:
  /// **'モックでは選択時の見た目だけを確認できます。利用権の判定や設定の保存は行いません。'**
  String get mockSelectionNotice;

  /// 初期設定からホームへ進むボタン
  ///
  /// In ja, this message translates to:
  /// **'設定を完了してはじめる'**
  String get mockCompleteSetup;

  /// 保存ボタンの外観
  ///
  /// In ja, this message translates to:
  /// **'保存する'**
  String get mockSave;

  /// 画像変更のアイコンラベル
  ///
  /// In ja, this message translates to:
  /// **'プロフィール画像を変更'**
  String get mockPhoto;

  /// AI相手の明示
  ///
  /// In ja, this message translates to:
  /// **'AI'**
  String get mockAI;

  /// 声の種類のみを示すラベル
  ///
  /// In ja, this message translates to:
  /// **'男性の声'**
  String get mockMaleVoice;

  /// 声の種類のみを示すラベル
  ///
  /// In ja, this message translates to:
  /// **'女性の声'**
  String get mockFemaleVoice;

  /// 声の候補の説明
  ///
  /// In ja, this message translates to:
  /// **'選んだ言語でAIと会話を楽しめます。'**
  String get mockVoiceDescription;

  /// ランダム通話カード見出し
  ///
  /// In ja, this message translates to:
  /// **'ランダム通話'**
  String get mockRandomCall;

  /// ランダム通話カードの説明
  ///
  /// In ja, this message translates to:
  /// **'おすすめの相手とすぐに通話する'**
  String get mockRandomDescription;

  /// 新規チャットボタン
  ///
  /// In ja, this message translates to:
  /// **'新規チャット'**
  String get mockNewChat;

  /// サンプルメッセージの日付区切り
  ///
  /// In ja, this message translates to:
  /// **'今日'**
  String get mockToday;

  /// 履歴のサンプル日付
  ///
  /// In ja, this message translates to:
  /// **'昨日'**
  String get mockYesterday;

  /// 一覧の固定サンプル時刻
  ///
  /// In ja, this message translates to:
  /// **'10:30'**
  String get mockSampleTime;

  /// 会話の固定サンプル時刻
  ///
  /// In ja, this message translates to:
  /// **'10:25'**
  String get mockMessageTime;

  /// 未読件数のサンプル表示
  ///
  /// In ja, this message translates to:
  /// **'{count}'**
  String mockUnreadCount(int count);

  /// 架空の固定サンプル会話。AI生成は行わない
  ///
  /// In ja, this message translates to:
  /// **'{message, select, greeting{こんにちは！今日はどんな一日でしたか？} reply{こんにちは！今日はカフェに行きました。} question{いいですね。何を注文しましたか？} answer{カフェラテとチーズケーキです！} other{素敵ですね！カフェで過ごす時間はリラックスできますね。}}'**
  String mockMessage(String message);

  /// メッセージ入力のプレースホルダー
  ///
  /// In ja, this message translates to:
  /// **'メッセージを入力...'**
  String get mockMessageHint;

  /// 絵文字ボタンのラベル
  ///
  /// In ja, this message translates to:
  /// **'キーボードで絵文字を入力'**
  String get mockEmoji;

  /// 送信操作の外観
  ///
  /// In ja, this message translates to:
  /// **'送信する'**
  String get mockSend;

  /// チャットメニューのラベル
  ///
  /// In ja, this message translates to:
  /// **'その他'**
  String get mockMore;

  /// 会話削除メニュー
  ///
  /// In ja, this message translates to:
  /// **'この会話を削除'**
  String get mockDeleteConversation;

  /// チャット会話を削除する前の確認文
  ///
  /// In ja, this message translates to:
  /// **'この会話とメッセージに加え、全日付のチャット・通話の日次振り返りをすべて削除します。他の会話の振り返りも削除されます。'**
  String get chatDeleteConfirmation;

  /// チャット会話を削除できなかったときのエラー
  ///
  /// In ja, this message translates to:
  /// **'削除を完了できませんでした。アプリを開き直して確認し、会話が残っていれば再度削除してください。'**
  String get chatDeleteFailed;

  /// 第三者 AI へのチャット内容送信の同意タイトル
  ///
  /// In ja, this message translates to:
  /// **'チャット内容の送信について'**
  String get chatDataSharingTitle;

  /// 送信先・目的・データの種類と同意の有効範囲の説明
  ///
  /// In ja, this message translates to:
  /// **'AI の返信を生成するため、入力したメッセージと直近のチャット内容を HaloLang のサーバー経由で OpenAI へ送信します。同意は端末に保存され、重要な内容が変更された場合は改めて確認します。'**
  String get chatDataSharingDetail;

  /// チャット内容の送信に明示的に同意するボタン
  ///
  /// In ja, this message translates to:
  /// **'同意して送信'**
  String get chatDataSharingAccept;

  /// 有料の設定を使ったチャットの履歴を、利用権を確認できず閲覧のみとする案内
  ///
  /// In ja, this message translates to:
  /// **'この会話にメッセージを送信するには、スタンダードまたはプレミアムプランの利用権が必要です。履歴は引き続き閲覧できます。'**
  String get chatPaidPlanRequired;

  /// 振り返り画面と一覧タイトル
  ///
  /// In ja, this message translates to:
  /// **'会話の振り返り'**
  String get mockFeedback;

  /// 振り返りメニューと画面見出し
  ///
  /// In ja, this message translates to:
  /// **'今回の会話を振り返る'**
  String get mockReviewConversation;

  /// 実通話画面のタイトル
  ///
  /// In ja, this message translates to:
  /// **'通話中'**
  String get videoCallTitle;

  /// 通話が終了した状態
  ///
  /// In ja, this message translates to:
  /// **'通話が終了しました'**
  String get videoCallEnded;

  /// 通話画面を離れる操作
  ///
  /// In ja, this message translates to:
  /// **'戻る'**
  String get videoCallReturn;

  /// マイク使用の説明ダイアログを閉じる操作
  ///
  /// In ja, this message translates to:
  /// **'キャンセル'**
  String get videoCallCancel;

  /// マイク権限の説明後に通話を開始する操作
  ///
  /// In ja, this message translates to:
  /// **'通話を開始'**
  String get videoCallStart;

  /// Realtime APIへの接続中に表示
  ///
  /// In ja, this message translates to:
  /// **'接続中…'**
  String get videoCallConnecting;

  /// Realtime APIとの接続が確立した状態
  ///
  /// In ja, this message translates to:
  /// **'通話中'**
  String get videoCallConnected;

  /// 通話終了ボタン
  ///
  /// In ja, this message translates to:
  /// **'通話を終了'**
  String get videoCallEnd;

  /// 戻る操作時の通話終了確認
  ///
  /// In ja, this message translates to:
  /// **'通話を終了しますか？'**
  String get videoCallEndQuestion;

  /// 通話終了確認を閉じて通話へ戻る操作
  ///
  /// In ja, this message translates to:
  /// **'続ける'**
  String get videoCallContinue;

  /// マイクを無効にする操作
  ///
  /// In ja, this message translates to:
  /// **'マイクをミュート'**
  String get videoCallMicMute;

  /// 現在の発話を確定してAIへ送信し、マイクをミュートする操作
  ///
  /// In ja, this message translates to:
  /// **'発話を送信してミュート'**
  String get videoCallSendTurnAndMute;

  /// マイクを有効にする操作
  ///
  /// In ja, this message translates to:
  /// **'ミュート解除'**
  String get videoCallMicUnmute;

  /// 通話音声をスピーカーから出す操作
  ///
  /// In ja, this message translates to:
  /// **'スピーカー'**
  String get videoCallSpeakerOn;

  /// 通話音声を受話口から出す操作
  ///
  /// In ja, this message translates to:
  /// **'受話口'**
  String get videoCallSpeakerOff;

  /// OSのマイク権限を要求する直前に用途を説明
  ///
  /// In ja, this message translates to:
  /// **'音声会話のため、マイクを使用します。'**
  String get videoCallMicrophoneRationale;

  /// 通話開始前に直接WebRTCと非同期安全性検査の残存リスクを開示
  ///
  /// In ja, this message translates to:
  /// **'音声はOpenAI Realtime APIへ直接送られます。安全性チェックは通話と並行して行われるため、検知前にAI音声が再生される場合があります。検知時は通話を停止します。'**
  String get videoCallRealtimeNotice;

  /// 検証ユーザー限定の Qwen 通話を始める前の送信先・安全性検査・保存の告知
  ///
  /// In ja, this message translates to:
  /// **'検証用の通話です。マイクがオンの間、音声はPC上の検証用中継を経由して Alibaba Cloud Model Studio（Qwen Realtime、シンガポール）へ送信され、話し終わりを自動検出します。ミュートすると音声の送信を停止します。Qwenの入力文字起こしをOpenAI Moderationで検査し、合格した場合のみ応答を生成します。AIの応答テキストも再生前に検査し、合格した応答音声全体を再生します。HaloLang の中継は音声と会話内容を保存しません（各サービスでの取り扱いは各社の条件に従います）。同意は端末に保存され、重要な内容が変更された場合は再確認します。'**
  String get videoCallQwenValidationNotice;

  /// 配布用の通話開始前に送信先と安全性検査、端末保存を説明する
  ///
  /// In ja, this message translates to:
  /// **'クローズドテストの通話です。マイクがオンの間、音声をHaloLangの中継経由でAlibaba Cloud Model Studio（Qwen Realtime、シンガポール）に送ります。入力の文字起こしとAIの応答文をOpenAI Moderationで検査し、合格した応答だけを再生します。ミュートで音声送信を停止します。同意と通話履歴は端末に保存します。'**
  String get videoCallClosedTestNotice;

  /// 端末内音声処理とテキスト送信・履歴保存の説明
  ///
  /// In ja, this message translates to:
  /// **'音声は端末内で認識・合成し、外部へ送信しません。認識したテキストは安全性検査と応答生成のため、HaloLang のサーバー経由で OpenAI へ送信されます。会話履歴は最終更新から90日間保持され、設定から削除できます。同意は端末に保存され、重要な内容が変更された場合は改めて確認します。'**
  String get videoCallOnDeviceNotice;

  /// 通話データの処理に同意して開始するボタン
  ///
  /// In ja, this message translates to:
  /// **'同意して通話を開始'**
  String get videoCallConsentAgree;

  /// 通話中に翻訳機能が利用できない場合の案内
  ///
  /// In ja, this message translates to:
  /// **'翻訳は現在利用できません。'**
  String get videoCallTranslationUnavailable;

  /// 通話の月間推定原価枠に到達した場合
  ///
  /// In ja, this message translates to:
  /// **'今月の通話利用枠に達しました。翌月の初め（UTC）から再開できます。'**
  String get videoCallMonthlyCostLimit;

  /// Realtime APIへの接続失敗
  ///
  /// In ja, this message translates to:
  /// **'通話に接続できません。ネットワークを確認して再試行してください。'**
  String get videoCallConnectionFailure;

  /// 通話セッションの認可失敗
  ///
  /// In ja, this message translates to:
  /// **'通話を利用できません。利用権限を確認してください。'**
  String get videoCallAuthorizationFailure;

  /// 通話機能が停止中（FEATURE_PAUSED）で開始できない場合
  ///
  /// In ja, this message translates to:
  /// **'通話機能は現在停止中です。再開までお待ちください。'**
  String get videoCallFeaturePaused;

  /// 通話の利用上限（USAGE_LIMITED）に達した場合
  ///
  /// In ja, this message translates to:
  /// **'通話の利用上限に達しました。しばらくしてから再試行してください。'**
  String get videoCallUsageLimit;

  /// 通話の混雑（CALL_CAPACITY/TEMPORARILY_UNAVAILABLE）で開始できない場合
  ///
  /// In ja, this message translates to:
  /// **'通話が混み合っています。しばらくしてから再試行してください。'**
  String get videoCallCapacityBusy;

  /// 通話機能の設定・提供状態による失敗
  ///
  /// In ja, this message translates to:
  /// **'通話サービスを現在利用できません。'**
  String get videoCallUnavailable;

  /// 録音または再生の開始失敗
  ///
  /// In ja, this message translates to:
  /// **'音声を開始できませんでした。マイクやスピーカーの設定を確認してください。'**
  String get videoCallAudioFailure;

  /// マイク権限が拒否された場合
  ///
  /// In ja, this message translates to:
  /// **'マイクを利用できないため、通話を開始できません。'**
  String get videoCallPermissionFailure;

  /// マイク権限を設定画面から変更する必要がある場合
  ///
  /// In ja, this message translates to:
  /// **'マイクの使用が許可されていません。端末の設定で許可してください。'**
  String get videoCallPermissionPermanentlyDenied;

  /// マイク権限を変更するため端末の設定画面を開く操作
  ///
  /// In ja, this message translates to:
  /// **'端末の設定を開く'**
  String get videoCallOpenSettings;

  /// 通話セッションの有効期限切れ
  ///
  /// In ja, this message translates to:
  /// **'通話の有効期限が切れたため、通話を終了しました。'**
  String get videoCallSessionExpired;

  /// 端末の設定画面を開けなかった場合
  ///
  /// In ja, this message translates to:
  /// **'設定画面を開けませんでした。端末の設定からマイクを許可してください。'**
  String get videoCallSettingsFailure;

  /// サーバーから通話終了確認を受け取れなかった場合
  ///
  /// In ja, this message translates to:
  /// **'通話の切断を確認できませんでした。'**
  String get videoCallStopUnconfirmed;

  /// AI応答が安全確認でブロックされた場合
  ///
  /// In ja, this message translates to:
  /// **'安全性上の問題を検知したため、通話を終了しました。'**
  String get videoCallSafetyBlocked;

  /// 字幕がなくAI発話を待っている状態
  ///
  /// In ja, this message translates to:
  /// **'AIの応答を待っています…'**
  String get videoCallWaiting;

  /// 字幕がまだ届いていない場合
  ///
  /// In ja, this message translates to:
  /// **'字幕はまだありません。'**
  String get videoCallNoTranscript;

  /// 字幕で利用者を示す話者名
  ///
  /// In ja, this message translates to:
  /// **'あなた'**
  String get videoCallYou;

  /// 字幕でAIを示す話者名
  ///
  /// In ja, this message translates to:
  /// **'AI'**
  String get videoCallAssistant;

  /// 通話モックから戻る際の確認
  ///
  /// In ja, this message translates to:
  /// **'通話を終了しますか？'**
  String get mockEndCallQuestion;

  /// 通話終了の操作
  ///
  /// In ja, this message translates to:
  /// **'終了する'**
  String get mockEndCall;

  /// 通話画面にとどまる操作
  ///
  /// In ja, this message translates to:
  /// **'続ける'**
  String get mockContinue;

  /// 固定の通話時間サンプル
  ///
  /// In ja, this message translates to:
  /// **'03:24'**
  String get mockCallTime;

  /// 実際の通話でない旨の表示
  ///
  /// In ja, this message translates to:
  /// **'表示サンプル · 接続・録音はしていません'**
  String get mockCallPreview;

  /// 学習言語で表示する固定字幕サンプル
  ///
  /// In ja, this message translates to:
  /// **'週末は何をするのが好きですか？'**
  String get mockCallOriginal;

  /// 固定字幕の翻訳サンプル
  ///
  /// In ja, this message translates to:
  /// **'週末は何をするのが好きですか？'**
  String get mockCallTranslation;

  /// 字幕切り替え
  ///
  /// In ja, this message translates to:
  /// **'字幕'**
  String get mockSubtitles;

  /// 翻訳切り替え
  ///
  /// In ja, this message translates to:
  /// **'翻訳'**
  String get mockTranslation;

  /// マイク無効状態の操作ラベル
  ///
  /// In ja, this message translates to:
  /// **'ミュート解除'**
  String get mockUnmute;

  /// マイク有効状態の操作ラベル
  ///
  /// In ja, this message translates to:
  /// **'ミュート'**
  String get mockMute;

  /// 音声出力ボタン
  ///
  /// In ja, this message translates to:
  /// **'スピーカー'**
  String get mockSpeaker;

  /// 設定の通話セクション
  ///
  /// In ja, this message translates to:
  /// **'通話と振り返り'**
  String get mockCallSettings;

  /// 通話後の振り返り設定
  ///
  /// In ja, this message translates to:
  /// **'通話終了後に振り返る'**
  String get mockCallFeedback;

  /// データ管理セクション
  ///
  /// In ja, this message translates to:
  /// **'データ管理'**
  String get mockDataManagement;

  /// 全履歴削除の項目
  ///
  /// In ja, this message translates to:
  /// **'トーク履歴をすべて削除'**
  String get mockDeleteHistory;

  /// プロフィール初期化の項目
  ///
  /// In ja, this message translates to:
  /// **'プロフィールを初期化'**
  String get mockResetProfile;

  /// サーバーアカウント削除画面
  ///
  /// In ja, this message translates to:
  /// **'サーバーアカウントを削除'**
  String get mockDeleteAccount;

  /// データ管理下部のログインボタン
  ///
  /// In ja, this message translates to:
  /// **'ログイン'**
  String get mockLogin;

  /// No description provided for @accountTitle.
  ///
  /// In ja, this message translates to:
  /// **'アカウント'**
  String get accountTitle;

  /// 商用アカウント削除の影響
  ///
  /// In ja, this message translates to:
  /// **'サーバー上のアカウント、チャットの文脈、関連データを削除します。受付後はサーバー機能を使えなくなります。この端末のプロフィールと設定は残ります。'**
  String get accountDeletionLiveDetail;

  /// 削除への明示確認
  ///
  /// In ja, this message translates to:
  /// **'アカウントとサーバーデータの削除を確認しました'**
  String get accountDeletionConfirm;

  /// 削除が受付済みの状態
  ///
  /// In ja, this message translates to:
  /// **'削除を受け付けました。処理には数分かかることがあります。'**
  String get accountDeletionPending;

  /// 削除処理を再試行中の状態
  ///
  /// In ja, this message translates to:
  /// **'サーバーで削除を再試行しています。時間をおいて状況を確認してください。'**
  String get accountDeletionRetrying;

  /// 削除完了の状態
  ///
  /// In ja, this message translates to:
  /// **'サーバー上のアカウントと関連データを削除しました。'**
  String get accountDeletionCompleted;

  /// 削除受付が確認できない場合
  ///
  /// In ja, this message translates to:
  /// **'この端末では削除の受付を確認できませんでした。'**
  String get accountDeletionUnknown;

  /// 削除状況の照会ボタン
  ///
  /// In ja, this message translates to:
  /// **'削除状況を確認'**
  String get accountDeletionCheck;

  /// 完了後に端末の照会記録を消すボタン
  ///
  /// In ja, this message translates to:
  /// **'この端末の受付記録を消す'**
  String get accountDeletionClearReceipt;

  /// 最近のログインが必要な場合
  ///
  /// In ja, this message translates to:
  /// **'削除するには、アカウント画面でログアウトしてから再度ログインしてください。'**
  String get accountDeletionRecentLogin;

  /// 削除受付後に端末の資格情報の消去が失敗した場合
  ///
  /// In ja, this message translates to:
  /// **'削除は受け付けましたが、この端末のログイン情報を消去できませんでした。削除状況を再確認してください。'**
  String get accountDeletionCleanupFailed;

  /// 削除処理の通信または保存エラー
  ///
  /// In ja, this message translates to:
  /// **'削除状況を確認できませんでした。少し待ってから削除状況を確認してください。'**
  String get accountDeletionOperationFailed;

  /// AI 応答通報のボタンとタイトル
  ///
  /// In ja, this message translates to:
  /// **'応答を通報'**
  String get aiReportTitle;

  /// 通報で送信されるデータの説明
  ///
  /// In ja, this message translates to:
  /// **'理由を選ぶと通報します。応答の識別子と理由だけが送信され、会話本文は送信されません。'**
  String get aiReportDetail;

  /// 危険な出力の通報理由
  ///
  /// In ja, this message translates to:
  /// **'危険・有害な内容'**
  String get aiReportHarmful;

  /// 性的な出力の通報理由
  ///
  /// In ja, this message translates to:
  /// **'性的な内容'**
  String get aiReportSexual;

  /// 差別や嫌がらせの通報理由
  ///
  /// In ja, this message translates to:
  /// **'差別・嫌がらせ'**
  String get aiReportHate;

  /// その他の通報理由
  ///
  /// In ja, this message translates to:
  /// **'その他'**
  String get aiReportOther;

  /// AI 応答通報の受付結果
  ///
  /// In ja, this message translates to:
  /// **'通報を受け付けました。'**
  String get aiReportAccepted;

  /// 応答の通報期限切れ等
  ///
  /// In ja, this message translates to:
  /// **'この応答は通報できなくなりました。'**
  String get aiReportExpired;

  /// AI 応答通報の送信失敗
  ///
  /// In ja, this message translates to:
  /// **'通報を送信できませんでした。再試行してください。'**
  String get aiReportFailed;

  /// No description provided for @accountLoginDetail.
  ///
  /// In ja, this message translates to:
  /// **'チャットを利用するには、ブラウザーで HaloLang にログインしてください。'**
  String get accountLoginDetail;

  /// ログイン用メールアドレス
  ///
  /// In ja, this message translates to:
  /// **'メールアドレス'**
  String get accountEmail;

  /// ログイン用パスワード
  ///
  /// In ja, this message translates to:
  /// **'パスワード'**
  String get accountPassword;

  /// 変更後のパスワード
  ///
  /// In ja, this message translates to:
  /// **'新しいパスワード'**
  String get accountNewPassword;

  /// 認証または再設定の確認コード
  ///
  /// In ja, this message translates to:
  /// **'確認コード'**
  String get accountVerificationCode;

  /// 認証アプリ登録の案内
  ///
  /// In ja, this message translates to:
  /// **'認証アプリにこのキーを登録してください。'**
  String get accountAuthenticatorSetup;

  /// SMS 認証を選択
  ///
  /// In ja, this message translates to:
  /// **'SMS'**
  String get accountSmsMfa;

  /// メール認証を選択
  ///
  /// In ja, this message translates to:
  /// **'メール'**
  String get accountEmailMfa;

  /// 認証アプリを選択
  ///
  /// In ja, this message translates to:
  /// **'認証アプリ'**
  String get accountAuthenticatorMfa;

  /// 認証処理を続ける
  ///
  /// In ja, this message translates to:
  /// **'続ける'**
  String get accountContinue;

  /// ログイン画面へ戻る
  ///
  /// In ja, this message translates to:
  /// **'ログインに戻る'**
  String get accountBackToLogin;

  /// パスワード変更完了
  ///
  /// In ja, this message translates to:
  /// **'パスワードを変更しました。ログインしてください。'**
  String get accountPasswordResetComplete;

  /// 再設定コードを送信
  ///
  /// In ja, this message translates to:
  /// **'確認コードを送信'**
  String get accountSendResetCode;

  /// パスワードを再設定する
  ///
  /// In ja, this message translates to:
  /// **'パスワードをお忘れですか？'**
  String get accountForgotPassword;

  /// No description provided for @accountLogoutDetail.
  ///
  /// In ja, this message translates to:
  /// **'ログアウトすると、この端末に表示されているチャット履歴が消えます。サーバーに保存された会話データは削除されません。'**
  String get accountLogoutDetail;

  /// No description provided for @accountLogout.
  ///
  /// In ja, this message translates to:
  /// **'ログアウト'**
  String get accountLogout;

  /// No description provided for @accountOperationFailed.
  ///
  /// In ja, this message translates to:
  /// **'アカウントの操作を完了できませんでした。時間をおいて再試行してください。'**
  String get accountOperationFailed;

  /// アカウント操作の必須入力エラー
  ///
  /// In ja, this message translates to:
  /// **'必要な項目を入力してください。'**
  String get accountFieldsRequired;

  /// No description provided for @accountSessionExpired.
  ///
  /// In ja, this message translates to:
  /// **'ログインの有効期限が切れました。もう一度ログインしてください。'**
  String get accountSessionExpired;

  /// No description provided for @accountRevocationFailed.
  ///
  /// In ja, this message translates to:
  /// **'この端末からはログアウトしましたが、サーバー側のセッションは失効できませんでした。'**
  String get accountRevocationFailed;

  /// No description provided for @chatServerDataSharingDetail.
  ///
  /// In ja, this message translates to:
  /// **'AI の返信を生成するため、HaloLang はメッセージと会話の文脈を OpenAI に送信します。直近の会話の文脈は、次の返信に使うため HaloLang のサーバーに期限付きで保存されます。同意は端末に保存され、重要な内容が変更された場合は改めて確認します。'**
  String get chatServerDataSharingDetail;

  /// 商用チャットの個別削除確認
  ///
  /// In ja, this message translates to:
  /// **'この会話とメッセージを端末とサーバーの両方から削除し、全日付のチャット・通話の日次振り返りもすべて削除します。他の会話の振り返りも削除されます。'**
  String get chatServerDeleteConfirmation;

  /// 商用チャット履歴の保存範囲の案内
  ///
  /// In ja, this message translates to:
  /// **'送受信が完了したメッセージはサーバーに保存され、会話の最終更新から90日を過ぎると閲覧できなくなります。端末には保存しません。'**
  String get chatHistorySavedOnServer;

  /// チャット履歴の取得に失敗した場合
  ///
  /// In ja, this message translates to:
  /// **'チャット履歴を読み込めませんでした。'**
  String get chatHistoryLoadError;

  /// チャット履歴を再取得するボタン
  ///
  /// In ja, this message translates to:
  /// **'履歴を更新'**
  String get chatHistoryRefresh;

  /// 商用チャット履歴の全削除の確認
  ///
  /// In ja, this message translates to:
  /// **'端末内のチャットと、このアカウントのサーバー上の全チャット履歴を削除します。プロフィール、設定、購入状態は変更されません。'**
  String get settingDeleteServerHistoryDetail;

  /// 商用チャット履歴の全削除の完了通知
  ///
  /// In ja, this message translates to:
  /// **'チャット履歴をすべて削除しました。'**
  String get settingServerHistoryDeleted;

  /// チャット履歴の全削除が未完了の場合
  ///
  /// In ja, this message translates to:
  /// **'チャット履歴の削除を完了できませんでした。再試行してください。'**
  String get settingHistoryDeleteFailed;

  /// 未ログインで商用チャット履歴を全削除した場合
  ///
  /// In ja, this message translates to:
  /// **'サーバーのチャット履歴を削除するには、ログインしてください。'**
  String get settingHistoryDeleteSignIn;

  /// 製品の保持期間を説明
  ///
  /// In ja, this message translates to:
  /// **'サーバーの会話履歴とその振り返りは、会話の最終更新から90日を過ぎると閲覧できなくなり、その後削除されます。'**
  String get mockRetention;

  /// 法務関連のセクション
  ///
  /// In ja, this message translates to:
  /// **'ご利用にあたって'**
  String get mockLegalSection;

  /// プラン一覧のタイトル
  ///
  /// In ja, this message translates to:
  /// **'サブスクリプション'**
  String get mockSubscription;

  /// 無料プラン名
  ///
  /// In ja, this message translates to:
  /// **'Free'**
  String get mockFree;

  /// スタンダードプラン名
  ///
  /// In ja, this message translates to:
  /// **'スタンダードプラン'**
  String get mockStandard;

  /// プレミアムプラン名
  ///
  /// In ja, this message translates to:
  /// **'プレミアムプラン'**
  String get mockPremium;

  /// 無料プランの説明
  ///
  /// In ja, this message translates to:
  /// **'まずは気軽に試せる基本プランです。'**
  String get mockFreeDescription;

  /// スタンダードの説明
  ///
  /// In ja, this message translates to:
  /// **'4言語の日常・ビジネスチャットを楽しめます。'**
  String get mockStandardDescription;

  /// プレミアムの説明
  ///
  /// In ja, this message translates to:
  /// **'4言語のチャットと音声通話を楽しめます。'**
  String get mockPremiumDescription;

  /// 全プラン共通のチャット条件。短時間保護と商品上の回数枠を区別
  ///
  /// In ja, this message translates to:
  /// **'どのプランもログインが必要です。チャットの回数枠はありませんが、短時間にリクエストが集中した場合は一時的に制限します。'**
  String get subscriptionChatConditions;

  /// 無料プランの特徴を改行区切りで表示
  ///
  /// In ja, this message translates to:
  /// **'日本語・英語の日常テキストチャットのみ。無料チャットは利用状況に応じて一時的に制限される場合があります。'**
  String get mockFreeFeatures;

  /// スタンダードの特徴サンプル
  ///
  /// In ja, this message translates to:
  /// **'日本語・英語・中国語（簡体字）・韓国語の日常・ビジネスチャット。高性能モデルを利用できます。キャラクターは男性固定で、通話は利用できません。'**
  String get mockStandardFeatures;

  /// プレミアムの特徴サンプル
  ///
  /// In ja, this message translates to:
  /// **'4言語の日常・ビジネスチャットと音声通話。1日最大30分、月最大930分。男性・女性のキャラクターを選べます。'**
  String get mockPremiumFeatures;

  /// 未確定のサンプル価格であることを明示
  ///
  /// In ja, this message translates to:
  /// **'¥1,480 / 月（表示例）'**
  String get mockStandardPrice;

  /// 未確定のサンプル価格であることを明示
  ///
  /// In ja, this message translates to:
  /// **'¥2,680 / 月（表示例）'**
  String get mockPremiumPrice;

  /// プラン表示が正式な販売条件でない旨
  ///
  /// In ja, this message translates to:
  /// **'価格は検討中の案です。このサンプル画面では購入できません。'**
  String get mockPriceNotice;

  /// プレミアムの推奨バッジ
  ///
  /// In ja, this message translates to:
  /// **'おすすめ'**
  String get mockRecommended;

  /// プラン詳細へのボタン
  ///
  /// In ja, this message translates to:
  /// **'詳細を見る'**
  String get mockViewDetails;

  /// プラン詳細画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'プラン詳細'**
  String get mockPlanDetail;

  /// 契約情報の見出し
  ///
  /// In ja, this message translates to:
  /// **'契約状態'**
  String get mockContractStatus;

  /// 契約を確認済みと誤認させない表示
  ///
  /// In ja, this message translates to:
  /// **'未確認（モックでは契約情報を取得しません）'**
  String get mockContractUnverified;

  /// 購入ボタンの外観
  ///
  /// In ja, this message translates to:
  /// **'購入'**
  String get mockPurchase;

  /// 契約中の有料プランを別の有料プランに変更するボタン。購入とは区別する
  ///
  /// In ja, this message translates to:
  /// **'このプランに変更'**
  String get subscriptionChangePlan;

  /// 購入復元の操作
  ///
  /// In ja, this message translates to:
  /// **'購入の復元'**
  String get mockRestore;

  /// 自動更新・解約・復元の注意
  ///
  /// In ja, this message translates to:
  /// **'サブスクリプションは自動更新されます。自動更新の停止は、App Store または Google Play の定期購入設定から行います。購入の復元では端末の会話履歴は復元されません。'**
  String get mockRenewalNotice;

  /// 購入元ストアの定期購入管理画面を開く操作
  ///
  /// In ja, this message translates to:
  /// **'ストアで定期購入を管理'**
  String get subscriptionManageInStore;

  /// 購入元ストアの返金案内を開く操作
  ///
  /// In ja, this message translates to:
  /// **'ストアに返金を申請'**
  String get subscriptionRequestRefund;

  /// 外部ページを開く前に利用者へ表示する遷移先URL
  ///
  /// In ja, this message translates to:
  /// **'遷移先: {url}'**
  String subscriptionExternalDestination(String url);

  /// 返金の判断主体と返金を保証しないことの案内
  ///
  /// In ja, this message translates to:
  /// **'返金の可否は購入元ストアが法令と各ストアの手続きに基づいて判断します。返金を保証するものではありません。'**
  String get subscriptionRefundNotice;

  /// アプリや端末データの削除は解約にならないことの案内
  ///
  /// In ja, this message translates to:
  /// **'アプリを削除したり端末内のデータを消去したりしても、サブスクリプションは解約されません。'**
  String get subscriptionDeletionNotice;

  /// 外部ページを開けない場合の具体的なブラウザー操作案内
  ///
  /// In ja, this message translates to:
  /// **'ページを開けませんでした。上に表示されたURLをコピーしてブラウザーで開き、定期購入の停止または返金申請の案内に従ってください。'**
  String get subscriptionStoreOpenFailed;

  /// 法定表記画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'特定商取引法に基づく表記'**
  String get mockCommercialLaw;

  /// 法定表記の9項目見出し
  ///
  /// In ja, this message translates to:
  /// **'{field, select, seller{販売事業者} representative{運営責任者} address{所在地} contact{お問い合わせ先} price{販売価格} payment{お支払い方法} delivery{提供時期} cancellation{解約（自動更新の停止）} other{返品・キャンセル}}'**
  String mockLegalHeading(String field);

  /// 未確定情報を捏造しない法定表記サンプル
  ///
  /// In ja, this message translates to:
  /// **'{field, select, seller{未確定（表示サンプル）} representative{未確定（表示サンプル）} address{未確定（表示サンプル）} contact{設定内のお問い合わせよりご連絡ください。} price{アプリ内のサブスクリプション画面にてご確認いただけます。} payment{AppleのApp StoreおよびGoogle Playの決済。} delivery{正式な提供条件は公開前に確定します。} cancellation{App StoreまたはGoogle Playの定期購入設定から自動更新を停止できます。} other{各ストアの返金ルールと法務確認に基づき、公開前に確定します。}}'**
  String mockLegalBody(String field);

  /// 問い合わせ画面タイトル
  ///
  /// In ja, this message translates to:
  /// **'お問い合わせ'**
  String get mockContact;

  /// 問い合わせカテゴリ
  ///
  /// In ja, this message translates to:
  /// **'カテゴリ'**
  String get mockCategory;

  /// カテゴリの未選択表示
  ///
  /// In ja, this message translates to:
  /// **'選択してください'**
  String get mockSelect;

  /// 問い合わせカテゴリ5種
  ///
  /// In ja, this message translates to:
  /// **'{category, select, bug{不具合} purchase{購入・サブスクリプション} account{アカウント・削除} ai{AI 応答の報告} other{その他}}'**
  String mockContactCategory(String category);

  /// 問い合わせ本文の見出し
  ///
  /// In ja, this message translates to:
  /// **'お問い合わせ内容'**
  String get mockContactBody;

  /// 本文のプレースホルダー
  ///
  /// In ja, this message translates to:
  /// **'お問い合わせ内容をご入力ください'**
  String get mockContactHint;

  /// 返信先の項目
  ///
  /// In ja, this message translates to:
  /// **'返信先メールアドレス（任意）'**
  String get mockReplyEmail;

  /// 架空のメール入力例
  ///
  /// In ja, this message translates to:
  /// **'name@example.com'**
  String get mockEmailHint;

  /// 返信先の注意
  ///
  /// In ja, this message translates to:
  /// **'未入力の場合、個別の返信はできません。'**
  String get mockReplyHint;

  /// 問い合わせの個人情報注意
  ///
  /// In ja, this message translates to:
  /// **'パスワード・認証トークン・購入トークンや不要な個人情報は入力しないでください。会話履歴や端末情報を自動送信することはありません。'**
  String get mockContactSafety;

  /// 問い合わせが受付済みの場合
  ///
  /// In ja, this message translates to:
  /// **'お問い合わせを受け付けました。'**
  String get contactAccepted;

  /// 購入の保留または検証中
  ///
  /// In ja, this message translates to:
  /// **'ストアまたはサーバーでの購入確認を待っています。'**
  String get subscriptionPending;

  /// ストアで購入をキャンセルした場合
  ///
  /// In ja, this message translates to:
  /// **'購入はキャンセルされました。'**
  String get subscriptionCanceled;

  /// サーバー検証後の購入・復元確認
  ///
  /// In ja, this message translates to:
  /// **'購入を確認しました。'**
  String get subscriptionVerified;

  /// 復元できる購入がないか、アカウントが異なる場合
  ///
  /// In ja, this message translates to:
  /// **'このアカウントで有効な購入を確認できませんでした。'**
  String get subscriptionUnverified;

  /// ストアが返す現地通貨・税込表示を使った月額
  ///
  /// In ja, this message translates to:
  /// **'{price}／月'**
  String subscriptionMonthlyPrice(String price);

  /// ストアの3日間無料体験と終了後の料金の案内
  ///
  /// In ja, this message translates to:
  /// **'対象者には3日間の無料体験が適用されます。体験終了後は表示の月額で自動更新されます。適用資格はストアが判定します。'**
  String get subscriptionTrialNotice;

  /// ストアからの復元通知を待っている場合
  ///
  /// In ja, this message translates to:
  /// **'復元結果を待っています。'**
  String get subscriptionRestoreWaiting;

  /// 商用通話を提供する前の販売停止と、購入済みの利用者への案内
  ///
  /// In ja, this message translates to:
  /// **'有料プランの新規販売はまだ開始していません。購入済みのプランは復元できます。'**
  String get subscriptionSalesPaused;

  /// 振り返り生成前の明示確認
  ///
  /// In ja, this message translates to:
  /// **'このチャットに端末内で保存された直近のあなたの発言を OpenAI に送信して分析します。結果は端末に保存され、この画面またはチャットの削除で消せます。振り返りの生成には、チャットとは別の日次枠があります。'**
  String get feedbackConsent;

  /// 振り返りのみを削除する場合の確認
  ///
  /// In ja, this message translates to:
  /// **'この振り返り結果を削除します。元のチャットは残ります。'**
  String get feedbackDeleteConfirmation;

  /// 振り返り結果の位置づけ
  ///
  /// In ja, this message translates to:
  /// **'AI による今回の会話の参考情報です。語学力全体の判定ではありません。'**
  String get feedbackInformational;

  /// 会話の材料が不足する場合
  ///
  /// In ja, this message translates to:
  /// **'振り返るための発言が足りません。会話を続けてから再試行してください。'**
  String get feedbackInsufficient;

  /// 振り返りの利用権がない場合
  ///
  /// In ja, this message translates to:
  /// **'振り返りの生成にはスタンダード以上のプランが必要です。'**
  String get feedbackPlanRequired;

  /// 評価できなかった観点
  ///
  /// In ja, this message translates to:
  /// **'評価材料なし'**
  String get feedbackUnscored;

  /// AI が選ぶ事前定義された練習のヒント
  ///
  /// In ja, this message translates to:
  /// **'{hint, select, varyVocabulary{同じ意味を別の単語でも表現してみましょう。} addReason{理由を一言添えてみましょう。} shorterSentences{長い文を短い文に分けてみましょう。} checkGrammar{主語と動詞の関係を確認してみましょう。} other{相手にも質問を返してみましょう。}}'**
  String feedbackPracticeHint(String hint);

  /// 今回の会話で見られた強みの見出し
  ///
  /// In ja, this message translates to:
  /// **'今回見られた強み'**
  String get feedbackStrength;

  /// 次の会話で試す具体的な行動の見出し
  ///
  /// In ja, this message translates to:
  /// **'次に試すこと'**
  String get feedbackNextStep;

  /// フィードバックの根拠となった個別発言番号
  ///
  /// In ja, this message translates to:
  /// **'根拠となった発言 {messageIndex}'**
  String feedbackEvidenceMessage(int messageIndex);

  /// 日次通話フィードバックの根拠となった通話・発言番号
  ///
  /// In ja, this message translates to:
  /// **'通話 {sessionIndex} の発言 {messageIndex}'**
  String feedbackEvidenceCallMessage(int sessionIndex, int messageIndex);

  /// 問い合わせの入力内容が不正な場合
  ///
  /// In ja, this message translates to:
  /// **'入力内容を確認してください。'**
  String get contactInvalid;

  /// 問い合わせの受付結果を確認できない場合
  ///
  /// In ja, this message translates to:
  /// **'受付を確認できませんでした。入力を保持しています。同じ内容で再試行できます。'**
  String get contactFailed;

  /// アカウント削除と端末データの区別
  ///
  /// In ja, this message translates to:
  /// **'サーバーの同期を停止します。端末内の会話履歴・設定は保持されます。このモックでは削除要求を送信しません。'**
  String get mockAccountRetention;

  /// 課金が継続することの警告
  ///
  /// In ja, this message translates to:
  /// **'アカウントを削除してもサブスクリプションは解約されず、請求が継続する場合があります。継続課金を止めるには、App Store / Google Play で別途解約してください。削除後に有料機能を利用するには購入の再検証が必要になる場合があります。'**
  String get mockAccountWarning;

  /// ストア管理導線の外観
  ///
  /// In ja, this message translates to:
  /// **'ストアの定期購入を管理'**
  String get mockManageSubscription;

  /// アカウント削除の理解確認
  ///
  /// In ja, this message translates to:
  /// **'サブスクリプションの解約は別途必要と理解しました'**
  String get mockAccountAcknowledgement;

  /// 固定の振り返り生成日時
  ///
  /// In ja, this message translates to:
  /// **'2026年11月20日 10:30（サンプル）'**
  String get mockFeedbackDate;

  /// 振り返りの参考性とモックの明示
  ///
  /// In ja, this message translates to:
  /// **'AIによる参考情報の表示サンプルです。語学力全体の判定ではありません。実際の会話分析は行っていません。'**
  String get mockFeedbackNotice;

  /// 振り返りの5軸
  ///
  /// In ja, this message translates to:
  /// **'{axis, select, vocabulary{語彙力} structure{文章構成力} clarity{伝わりやすさ} grammar{文法の使い方} other{自然な表現}}'**
  String mockFeedbackAxis(String axis);

  /// 軸ごとの表示・読み上げ用スコア
  ///
  /// In ja, this message translates to:
  /// **'{value} / 5'**
  String mockScore(int value);

  /// 架空の振り返りサンプル
  ///
  /// In ja, this message translates to:
  /// **'身近な話題について、伝えたいことを短い文で表現できていました。'**
  String get mockFeedbackSummary;

  /// ヒントセクション
  ///
  /// In ja, this message translates to:
  /// **'次の会話のヒント'**
  String get mockHints;

  /// 会話を引用しないヒント2件
  ///
  /// In ja, this message translates to:
  /// **'・理由を一言添えると、会話がさらに広がります。\n\n・相手にも質問を返してみましょう。'**
  String get mockFeedbackHints;

  /// 振り返り削除の操作
  ///
  /// In ja, this message translates to:
  /// **'この振り返りを削除'**
  String get mockDeleteFeedback;

  /// エラー画面の見出し
  ///
  /// In ja, this message translates to:
  /// **'接続できませんでした'**
  String get mockErrorTitle;

  /// エラー画面の平易な案内
  ///
  /// In ja, this message translates to:
  /// **'インターネット接続を確認して、\nもう一度お試しください。'**
  String get mockErrorBody;

  /// 再試行ボタン
  ///
  /// In ja, this message translates to:
  /// **'再試行'**
  String get mockRetry;

  /// 新しいチャットの空状態
  ///
  /// In ja, this message translates to:
  /// **'メッセージを送信して、会話を始めましょう。'**
  String get chatEmpty;

  /// チャットの入力欄
  ///
  /// In ja, this message translates to:
  /// **'メッセージを入力...'**
  String get chatInputHint;

  /// チャットの送信ボタン
  ///
  /// In ja, this message translates to:
  /// **'メッセージを送信'**
  String get chatSend;

  /// 失敗した送信またはAI応答を再試行
  ///
  /// In ja, this message translates to:
  /// **'再試行'**
  String get chatRetry;

  /// 利用者メッセージの送信中状態
  ///
  /// In ja, this message translates to:
  /// **'送信中'**
  String get chatSending;

  /// AI応答のストリーミング中状態
  ///
  /// In ja, this message translates to:
  /// **'応答を生成中...'**
  String get chatStreaming;

  /// AI応答の生成中に表示する記号
  ///
  /// In ja, this message translates to:
  /// **'...'**
  String get chatTypingIndicator;

  /// メッセージ送信失敗状態
  ///
  /// In ja, this message translates to:
  /// **'送信に失敗しました'**
  String get chatMessageFailed;

  /// AI応答の中断状態
  ///
  /// In ja, this message translates to:
  /// **'応答が中断されました'**
  String get chatInterrupted;

  /// メッセージ上限超過時の案内
  ///
  /// In ja, this message translates to:
  /// **'メッセージは2,000文字以内で入力してください。'**
  String get chatMessageTooLong;

  /// チャットAPI未設定または機能利用不可の案内
  ///
  /// In ja, this message translates to:
  /// **'チャットサービスを利用できません。設定を確認してから再試行してください。'**
  String get chatUnavailable;

  /// APIが入力を拒否した場合の案内
  ///
  /// In ja, this message translates to:
  /// **'メッセージを確認して、もう一度お試しください。'**
  String get chatInvalidInput;

  /// 安全確認でブロックされた入力または応答に表示する案内
  ///
  /// In ja, this message translates to:
  /// **'安全上の理由で応答を表示できませんでした。入力を変えてもう一度お試しください。'**
  String get chatSafetyBlocked;

  /// 一時セッション認証失敗時の案内
  ///
  /// In ja, this message translates to:
  /// **'セッションを確認できませんでした。再試行してください。'**
  String get chatAuthenticationFailed;

  /// App Check失敗時の案内
  ///
  /// In ja, this message translates to:
  /// **'アプリの確認に失敗しました。アプリを再起動してお試しください。'**
  String get chatAppCheckFailed;

  /// APIの短時間レート制限
  ///
  /// In ja, this message translates to:
  /// **'リクエストが多すぎます。時間をおいて再試行してください。'**
  String get chatRateLimited;

  /// サーバー側の利用上限
  ///
  /// In ja, this message translates to:
  /// **'利用上限に達しました。'**
  String get chatQuotaExceeded;

  /// サーバーが無料の月間原価枠超過を明示した場合のみ表示
  ///
  /// In ja, this message translates to:
  /// **'このアカウントの今月の無料チャット枠に達しました。次の月の初め（UTC）から再開できます。'**
  String get chatFreeMonthlyBudget;

  /// 生成要求の競合
  ///
  /// In ja, this message translates to:
  /// **'別の応答処理と競合しました。再試行してください。'**
  String get chatRequestConflict;

  /// AI応答のタイムアウト
  ///
  /// In ja, this message translates to:
  /// **'応答がタイムアウトしました。再試行してください。'**
  String get chatTimedOut;

  /// バックエンド一時障害
  ///
  /// In ja, this message translates to:
  /// **'現在サービスを利用できません。時間をおいて再試行してください。'**
  String get chatServiceUnavailable;

  /// 通信エラー
  ///
  /// In ja, this message translates to:
  /// **'通信に失敗しました。ネットワークを確認して再試行してください。'**
  String get chatNetworkError;

  /// その他のチャットエラー
  ///
  /// In ja, this message translates to:
  /// **'エラーが発生しました。再試行してください。'**
  String get chatUnknownError;

  /// 再試行可能時刻
  ///
  /// In ja, this message translates to:
  /// **'{time}以降に再試行できます。'**
  String chatRetryAt(String time);

  /// プロフィール読み込み失敗
  ///
  /// In ja, this message translates to:
  /// **'学習設定を読み込めませんでした。'**
  String get chatProfileLoadError;

  /// チャット一覧が空のときの案内
  ///
  /// In ja, this message translates to:
  /// **'会話はまだありません。新しいチャットを始めましょう。'**
  String get chatListEmpty;

  /// 選択中のフィルターに一致する会話がない場合の案内
  ///
  /// In ja, this message translates to:
  /// **'この条件に一致する会話はありません。'**
  String get chatListNoMatches;

  /// メッセージがない会話のプレビュー
  ///
  /// In ja, this message translates to:
  /// **'メッセージはまだありません'**
  String get chatListNoMessages;

  /// 期限切れや削除等で会話が履歴にない場合の案内
  ///
  /// In ja, this message translates to:
  /// **'この会話は履歴から開けません。'**
  String get chatConversationUnavailable;

  /// 履歴がメモリ内のみで、アプリ終了時に消えることの表示
  ///
  /// In ja, this message translates to:
  /// **'会話はアプリ起動中のみ保持され、端末には保存されません。アプリを終了すると消去されます。'**
  String get chatNotSaved;

  /// 職業選択欄の補足（初期設定）
  ///
  /// In ja, this message translates to:
  /// **'任意です。有料プランのビジネス会話で職業別の場面を練習するときだけ、職業の種類をサーバーへ送信します。'**
  String get occupationSelectNotice;

  /// チャット画面：職業別シナリオの場面選択ボタン
  ///
  /// In ja, this message translates to:
  /// **'場面を選ぶ'**
  String get chatScenarioPick;

  /// 場面選択シートのタイトル
  ///
  /// In ja, this message translates to:
  /// **'練習する業務場面'**
  String get chatScenarioPickerTitle;

  /// 場面選択：ランダムに選ぶ
  ///
  /// In ja, this message translates to:
  /// **'おまかせ'**
  String get chatScenarioRandom;

  /// 場面選択：場面なしの通常のビジネス会話にする
  ///
  /// In ja, this message translates to:
  /// **'通常の会話'**
  String get chatScenarioNone;

  /// 場面カード：AI の相手役
  ///
  /// In ja, this message translates to:
  /// **'相手役：{role}'**
  String chatScenarioCounterpart(String role);

  /// 場面カード：会話の目標
  ///
  /// In ja, this message translates to:
  /// **'目標：{goal}'**
  String chatScenarioGoal(String goal);

  /// 場面カード：架空の相手役であることと入力の注意
  ///
  /// In ja, this message translates to:
  /// **'AI は架空の相手役です。専門的な助言は行いません。'**
  String get chatScenarioDisclaimer;

  /// 場面付き会話の初回注意のタイトル
  ///
  /// In ja, this message translates to:
  /// **'業務場面の練習について'**
  String get chatScenarioNoticeTitle;

  /// 場面付き会話の初回注意の本文
  ///
  /// In ja, this message translates to:
  /// **'この会話では、あなたの職業に合わせた架空の業務場面で練習します。実在の顧客・同僚の情報、社外秘の情報、個人情報は入力せず、架空の内容に置き換えてください。AI は専門的な判断や助言を行いません。練習した場面と語彙の使用状況は学習記録として保存され、設定からいつでも削除できます。'**
  String get chatScenarioNoticeDetail;

  /// 場面付き会話の初回注意の同意ボタン
  ///
  /// In ja, this message translates to:
  /// **'確認しました'**
  String get chatScenarioNoticeAccept;

  /// 設定画面：学習記録への導線
  ///
  /// In ja, this message translates to:
  /// **'学習記録'**
  String get settingLearningRecords;

  /// 学習記録画面のタイトル
  ///
  /// In ja, this message translates to:
  /// **'学習記録'**
  String get learningRecordsTitle;

  /// 学習記録画面の説明
  ///
  /// In ja, this message translates to:
  /// **'Standard / Premium の職業別シナリオ チャットで練習した場面、語彙、フィードバックのヒント回数を記録します。Free プランでは新たに記録されませんが、既存の記録は閲覧・削除できます。会話の本文は保存しません。記録は最後の利用から180日で自動的に削除されます。トーク履歴を削除しても学習記録は削除されないため、ここから削除してください。'**
  String get learningRecordsDescription;

  /// 学習記録がない場合
  ///
  /// In ja, this message translates to:
  /// **'学習記録はまだありません。ビジネス会話で職業別の場面を選んで練習すると、ここに記録されます。'**
  String get learningRecordsEmpty;

  /// 学習記録の取得に失敗した場合
  ///
  /// In ja, this message translates to:
  /// **'学習記録を読み込めませんでした。'**
  String get learningRecordsLoadFailed;

  /// 学習記録の再読み込みボタン
  ///
  /// In ja, this message translates to:
  /// **'再試行'**
  String get learningRecordsRetry;

  /// 練習した場面数と場面カタログの場面数
  ///
  /// In ja, this message translates to:
  /// **'練習した場面 {count} / {total}'**
  String learningRecordsPracticedScenes(int count, int total);

  /// フィードバックのヒント回数の見出し
  ///
  /// In ja, this message translates to:
  /// **'フィードバックのヒント'**
  String get learningRecordsHints;

  /// ヒントの出現回数
  ///
  /// In ja, this message translates to:
  /// **'{count}回'**
  String learningRecordsHintCount(int count);

  /// 最終利用日
  ///
  /// In ja, this message translates to:
  /// **'最終利用：{date}'**
  String learningRecordsLastUsed(String date);

  /// 該当する項目がない場合
  ///
  /// In ja, this message translates to:
  /// **'まだありません'**
  String get learningRecordsNone;

  /// 場面カタログを取得できない場合の注意
  ///
  /// In ja, this message translates to:
  /// **'場面・語彙の名前を読み込めませんでした。'**
  String get learningRecordsCatalogUnavailable;

  /// 学習記録の個別削除ボタン
  ///
  /// In ja, this message translates to:
  /// **'この記録を削除'**
  String get learningRecordsDelete;

  /// 学習記録の全削除ボタン
  ///
  /// In ja, this message translates to:
  /// **'すべて削除'**
  String get learningRecordsDeleteAll;

  /// 学習記録削除の確認タイトル
  ///
  /// In ja, this message translates to:
  /// **'この学習記録を削除しますか？'**
  String get learningRecordsDeleteTitle;

  /// 学習記録の個別削除の確認本文
  ///
  /// In ja, this message translates to:
  /// **'「{target}」の学習記録を削除します。会話履歴は削除されません。'**
  String learningRecordsDeleteDetail(String target);

  /// 学習記録削除の実行ボタン
  ///
  /// In ja, this message translates to:
  /// **'削除'**
  String get learningRecordsDeleteConfirm;

  /// 学習記録の削除に失敗した場合
  ///
  /// In ja, this message translates to:
  /// **'削除できませんでした。時間をおいて再度お試しください。'**
  String get learningRecordsDeleteFailed;

  /// 場面付きチャットがプランの対象外だった場合
  ///
  /// In ja, this message translates to:
  /// **'この場面はご利用のプランでは使えません。プランを確認するか、通常の会話で続けてください。'**
  String get chatScenarioNotAvailable;

  /// 学習記録カードの対象（職業・学習言語）
  ///
  /// In ja, this message translates to:
  /// **'{occupation}・{language}'**
  String learningRecordsRecordTarget(String occupation, String language);

  /// 学習記録カード：語彙の見出し
  ///
  /// In ja, this message translates to:
  /// **'語彙'**
  String get learningRecordsVocabulary;

  /// 語彙の状態：利用者の発言で使えた
  ///
  /// In ja, this message translates to:
  /// **'使えた'**
  String get learningRecordsVocabularyUsed;

  /// 語彙の状態：AI が提示したが未使用
  ///
  /// In ja, this message translates to:
  /// **'提示済み・未使用'**
  String get learningRecordsVocabularyPresented;

  /// 学習記録の全削除の確認タイトル
  ///
  /// In ja, this message translates to:
  /// **'すべての学習記録を削除しますか？'**
  String get learningRecordsDeleteAllTitle;

  /// 学習記録の全削除の確認本文
  ///
  /// In ja, this message translates to:
  /// **'この操作は取り消せません。会話履歴は削除されません。'**
  String get learningRecordsDeleteAllDetail;

  /// 学習記録の削除完了の通知
  ///
  /// In ja, this message translates to:
  /// **'学習記録を削除しました。'**
  String get learningRecordsDeleted;

  /// 学習記録の削除が頻度制限された場合
  ///
  /// In ja, this message translates to:
  /// **'操作が集中しています。しばらく待ってから再度お試しください。'**
  String get learningRecordsRateLimited;

  /// 職業選択：職業を選ばない（未選択）
  ///
  /// In ja, this message translates to:
  /// **'選択しない'**
  String get occupationNotSelected;

  /// 外部AI処理の同意画面の見出し
  ///
  /// In ja, this message translates to:
  /// **'外部AIによる処理について'**
  String get externalAiConsentTitle;

  /// 同意画面の暫定文書である旨の注記
  ///
  /// In ja, this message translates to:
  /// **'開発用の暫定文書です。正式版の公開時には改めて同意を確認します。'**
  String get externalAiConsentDraftNotice;

  /// 外部AI処理の説明の導入文
  ///
  /// In ja, this message translates to:
  /// **'HaloLangのAI会話機能は、入力した内容を外部のAIサービスへ送信して処理します。HaloLangは送信内容を学習や品質改善に利用しません。外部のAIサービスでの取扱いは、プライバシーポリシーをご確認ください。'**
  String get externalAiConsentIntro;

  /// 同意済みでもアプリの再起動後に再確認する旨
  ///
  /// In ja, this message translates to:
  /// **'同意した後も、アプリが再起動されると改めて同意を確認します。'**
  String get externalAiConsentSessionNotice;

  /// 同意画面：チャットの見出し
  ///
  /// In ja, this message translates to:
  /// **'チャット'**
  String get externalAiConsentChatTitle;

  /// 同意画面：チャットで送信する内容・処理先・目的
  ///
  /// In ja, this message translates to:
  /// **'チャット本文と会話の文脈を、HaloLangのサーバー経由でOpenAIへ一時的に送信し、安全性の確認と応答の生成に使用します。'**
  String get externalAiConsentChatBody;

  /// 同意画面：音声通話の見出し
  ///
  /// In ja, this message translates to:
  /// **'音声通話（提供時）'**
  String get externalAiConsentCallTitle;

  /// 同意画面：音声通話で送信する内容・処理先・目的
  ///
  /// In ja, this message translates to:
  /// **'マイク音声をAWS上の中継を経由してQwen Realtimeへ送信し、音声認識・応答生成・音声合成に使用します。文字起こしとAIの応答は、OpenAIで安全性を確認します。カメラ映像は送信しません。'**
  String get externalAiConsentCallBody;

  /// 同意画面：会話の振り返りの見出し
  ///
  /// In ja, this message translates to:
  /// **'会話の振り返り'**
  String get externalAiConsentFeedbackTitle;

  /// 同意画面：振り返り生成で送信する内容と目的
  ///
  /// In ja, this message translates to:
  /// **'振り返りを作成するとき、会話の発話テキストをHaloLangのサーバー経由でOpenAIへ一時的に送信し、安全性の確認と振り返りの生成に使用します。'**
  String get externalAiConsentFeedbackBody;

  /// 同意画面：保存・保持の見出し
  ///
  /// In ja, this message translates to:
  /// **'保存と保持'**
  String get externalAiConsentHandlingTitle;

  /// 同意画面：会話本文の保存と外部事業者の保持
  ///
  /// In ja, this message translates to:
  /// **'会話本文はHaloLangのサーバーに履歴として保存しません。外部のAIサービスは、不正利用の監視などのため一定期間データを保持する場合があります。詳しくはプライバシーポリシーをご確認ください。'**
  String get externalAiConsentHandlingBody;

  /// 同意画面：同意しない場合の見出し
  ///
  /// In ja, this message translates to:
  /// **'同意しない場合'**
  String get externalAiConsentDeclineTitle;

  /// 同意画面：拒否時の影響と後から同意できる旨
  ///
  /// In ja, this message translates to:
  /// **'同意しなくてもアプリは利用できますが、チャット・音声通話・振り返りなどAIを使う機能は利用できません。これらの機能を開始するときに、あらためて同意できます。'**
  String get externalAiConsentDeclineBody;

  /// 同意画面：同意ボタン
  ///
  /// In ja, this message translates to:
  /// **'同意する'**
  String get externalAiConsentAccept;

  /// 同意画面：同意しないで進むボタン
  ///
  /// In ja, this message translates to:
  /// **'同意しないで進む'**
  String get externalAiConsentDecline;

  /// 同意画面（機能から開いた場合）：同意せずに閉じるボタン
  ///
  /// In ja, this message translates to:
  /// **'同意しないで戻る'**
  String get externalAiConsentClose;

  /// 同意・拒否の保存に失敗した場合
  ///
  /// In ja, this message translates to:
  /// **'回答を保存できませんでした。もう一度お試しください。'**
  String get externalAiConsentSaveFailed;

  /// チャット・通話から外部AI同意画面を開くボタン
  ///
  /// In ja, this message translates to:
  /// **'外部AI処理の説明を確認する'**
  String get externalAiConsentOpen;

  /// 設定画面から外部AI処理の同意状態と撤回を管理する導線
  ///
  /// In ja, this message translates to:
  /// **'外部AI処理の同意'**
  String get settingExternalAiConsent;

  /// 外部AI同意設定画面のタイトル
  ///
  /// In ja, this message translates to:
  /// **'外部AI処理の同意'**
  String get externalAiConsentSettingsTitle;

  /// 同意撤回後の送信停止、既送信データとローカルデータの扱い
  ///
  /// In ja, this message translates to:
  /// **'この画面で外部AI処理への同意を確認・撤回できます。撤回すると、今後のチャット・通話・振り返りなどの外部AI送信を停止します。すでに送信した内容は回収できない場合があります。端末内の会話履歴や振り返り結果は保持され、個別削除または保存期限に従って消去されます。'**
  String get externalAiConsentSettingsDescription;

  /// 外部AI同意設定画面の状態見出し
  ///
  /// In ja, this message translates to:
  /// **'現在の同意状態'**
  String get externalAiConsentStatusHeading;

  /// 現行版の外部AI処理に同意済み
  ///
  /// In ja, this message translates to:
  /// **'同意済み'**
  String get externalAiConsentStatusAccepted;

  /// 外部AI処理への同意を拒否または撤回済み
  ///
  /// In ja, this message translates to:
  /// **'同意していません'**
  String get externalAiConsentStatusDeclined;

  /// 外部AI処理の告知に未回答
  ///
  /// In ja, this message translates to:
  /// **'未回答'**
  String get externalAiConsentStatusNotAnswered;

  /// 告知の変更またはアプリの再起動により再同意が必要
  ///
  /// In ja, this message translates to:
  /// **'外部AI処理への同意を再確認してください。'**
  String get externalAiConsentStatusReconsentRequired;

  /// 同意状態の読込失敗と送信拒否を案内する
  ///
  /// In ja, this message translates to:
  /// **'同意状態を確認できませんでした。再試行してください。状態を確認できない場合、外部AIへの送信は許可されません。'**
  String get externalAiConsentSettingsLoadFailed;

  /// 外部AI同意状態の再読込
  ///
  /// In ja, this message translates to:
  /// **'状態を再確認'**
  String get externalAiConsentSettingsRetry;

  /// 今後の外部AI処理への同意を撤回する操作
  ///
  /// In ja, this message translates to:
  /// **'外部AIへの同意を撤回する'**
  String get externalAiConsentWithdraw;

  /// 外部AI処理への同意撤回完了の通知
  ///
  /// In ja, this message translates to:
  /// **'同意を撤回しました。今後の外部AI送信は停止されます。'**
  String get externalAiConsentWithdrawn;

  /// チャット：外部AI処理への同意がないため送信できない場合
  ///
  /// In ja, this message translates to:
  /// **'チャットを使うには、外部AIによる処理への同意が必要です。'**
  String get chatExternalAiConsentRequired;

  /// 通話：外部AI処理への同意がないため開始できない場合
  ///
  /// In ja, this message translates to:
  /// **'通話を使うには、外部AIによる処理への同意が必要です。'**
  String get videoCallExternalAiConsentRequired;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) =>
      <String>['en', 'ja', 'ko', 'zh'].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when language+script codes are specified.
  switch (locale.languageCode) {
    case 'zh':
      {
        switch (locale.scriptCode) {
          case 'Hans':
            return AppLocalizationsZhHans();
        }
        break;
      }
  }

  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'en':
      return AppLocalizationsEn();
    case 'ja':
      return AppLocalizationsJa();
    case 'ko':
      return AppLocalizationsKo();
    case 'zh':
      return AppLocalizationsZh();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}
