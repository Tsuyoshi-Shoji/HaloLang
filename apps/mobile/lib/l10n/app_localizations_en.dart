// ignore: unused_import
import 'package:intl/intl.dart' as intl;
import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get supportEmailInstructions =>
      'For support or help with a privacy request, email us in Japanese at the address below. Do not send conversations, audio, proof of purchase, request codes, device IDs, passwords or credentials. Sending an email alone does not verify your identity or complete a deletion request.';

  @override
  String get privacyRequestTitle => 'Contact and privacy requests';

  @override
  String get privacyRequestInstructions =>
      'Contact us through the external form. The form, guidance, and replies are in Japanese only. Privacy requests can be submitted without a code. To identify this device\'s server records, issue a code, submit the form, and confirm on this device.';

  @override
  String get privacyRequestOpenForm => 'Open contact form';

  @override
  String get privacyRequestIssueCode => 'Issue request code';

  @override
  String get privacyRequestCodeInstructions =>
      'This code is shown only now. Enter it in the form, then confirm the case number and code on this device.';

  @override
  String get privacyRequestCaseNumber => 'Case number';

  @override
  String get privacyRequestCode => 'Request code';

  @override
  String get privacyRequestConfirm => 'Confirm on this device';

  @override
  String get privacyRequestConfirmed =>
      'Device confirmation is complete. Your request has not yet been processed.';

  @override
  String get privacyRequestInvalid => 'Check the case number and request code.';

  @override
  String get privacyRequestAuthentication =>
      'Could not verify this device. Try again later.';

  @override
  String get privacyRequestRateLimited =>
      'The code issuance limit was reached. Try again later.';

  @override
  String get privacyRequestConflict =>
      'The request conflicted. Check your input.';

  @override
  String get privacyRequestUnavailable => 'Unavailable. Try again later.';

  @override
  String get occupationOfficeWorker => 'Office worker (administration)';

  @override
  String get occupationSales => 'Sales';

  @override
  String get occupationSoftwareEngineer => 'Software engineer';

  @override
  String get occupationHospitality => 'Hotel and hospitality';

  @override
  String get occupationRetail => 'Retail';

  @override
  String get occupationFoodService => 'Food service';

  @override
  String get occupationNurseCaregiver => 'Nursing and caregiving';

  @override
  String get occupationStudentJobSeeker => 'Student or job seeker';

  @override
  String get occupationManager => 'Manager';

  @override
  String get occupationMarketing => 'Marketing and public relations';

  @override
  String get occupationCustomerSupport => 'Customer support';

  @override
  String get occupationDesigner => 'Designer';

  @override
  String get occupationTeacher => 'Teacher or instructor';

  @override
  String get occupationLogistics => 'Logistics and trade';

  @override
  String get occupationTourismGuide => 'Tour guide and travel';

  @override
  String get occupationResearcher => 'Researcher';

  @override
  String get occupationGovernmentPublicService =>
      'Government and public service (including diplomacy and overseas posts)';

  @override
  String get occupationNone => 'None of these';

  @override
  String get legalReleaseUnavailable =>
      'The terms of use and privacy policy have not yet been approved. This version of HaloLang is not available for use.';

  @override
  String get callListVoiceExamples =>
      'Voice types shown as examples (availability unverified)';

  @override
  String get callListProfileError =>
      'Could not load your profile. Check your settings or try again.';

  @override
  String get callListEntitlementError =>
      'Could not verify your entitlement. Calls cannot start. Please try again.';

  @override
  String get callListPremiumRequired =>
      'Business conversations are included in Standard and Premium.';

  @override
  String get callListFreeRestriction => 'Calls require a Premium plan.';

  @override
  String get callListAvailabilityUnavailable =>
      'Calls cannot start yet because voice availability cannot be verified.';

  @override
  String get callListOpenSettings => 'Check profile settings';

  @override
  String get settingPreviewNotice =>
      'This is a preview only. Sending and deletion are not available yet.';

  @override
  String get settingNotSet => 'Not set';

  @override
  String get settingPersonalDetailsNotice =>
      'Occupation is optional and stored on this device. Your occupation type is sent to the server only when you use occupation scenarios.';

  @override
  String get settingCallFeaturesUnavailable =>
      'Configure call subtitles, translation, and post-call feedback.';

  @override
  String get settingFeedbackExplanation =>
      'When enabled, your finalized speech transcripts are temporarily held in device memory during the call, regardless of subtitles. After the call they are sent to OpenAI to generate feedback, and only the result is saved on your device. Speech transcripts used for analysis are not saved. Turning this off discards the temporary analysis input. Results can be deleted from your history.';

  @override
  String get settingFeedbackEnable => 'Turn on preference';

  @override
  String get settingDeleteHistoryDetail =>
      'Delete all conversations, messages and feedback on this device. Your profile and purchases will remain.';

  @override
  String get settingDeleteSessionHistoryDetail =>
      'Delete all chats and messages kept while the app is running. Your profile, settings, and purchases will not change.';

  @override
  String get settingDeleteHistoryConfirm => 'Delete';

  @override
  String get settingSessionHistoryDeleted =>
      'All chat history from this app session was deleted.';

  @override
  String get settingResetProfileDetail =>
      'Reset your display name, image, learning language and conversation mode. Your history and store subscription will remain.';

  @override
  String get settingAccountRetention =>
      'This stops server sync. Your conversations and settings on this device remain.';

  @override
  String get settingPhotoCamera => 'Take a photo';

  @override
  String get settingPhotoLibrary => 'Choose a photo';

  @override
  String get settingPhotoRemove => 'Remove photo';

  @override
  String get settingPhotoError =>
      'Could not load the image. Choose a JPEG or PNG of at most 10 MiB and 16 megapixels.';

  @override
  String get settingPhotoAccessError =>
      'Could not select the image. Check your device permissions and available storage.';

  @override
  String get settingCameraExplanation =>
      'The camera is used to take your profile photo.';

  @override
  String get settingUnavailable => 'This feature is not available yet.';

  @override
  String get settingDiscardChanges => 'Discard your unsaved changes?';

  @override
  String get settingDiscard => 'Discard';

  @override
  String get startupSaving => 'Saving…';

  @override
  String get startupRetry => 'Retry';

  @override
  String get startupClose => 'Close';

  @override
  String get startupLoadError =>
      'Saved settings could not be read. Your data has not been changed. Unlock your device and try again.';

  @override
  String get startupSaveError =>
      'Could not save. Please try again on this screen.';

  @override
  String get termsDraftNotice =>
      'These are temporary development documents. You will be asked to agree again when the official version is released.';

  @override
  String get termsLoadError =>
      'Could not load the documents. Agreement is disabled until the full documents are available.';

  @override
  String get termsDeclined =>
      'You have not agreed, so use of the app has not started. Please close the app.';

  @override
  String get initialSettingsNameError =>
      'Enter 1–32 Unicode characters after trimming spaces. Line breaks and control characters are not allowed.';

  @override
  String get initialSettingsEntitlementUnknown =>
      'Your access could not be verified. You can save Japanese or English daily conversation as local settings. Paid options require verification. Your plan has not been changed.';

  @override
  String get initialSettingsChecking => 'Checking access…';

  @override
  String get initialSettingsSelectionUnavailable =>
      'This selection requires verified access. Please select an available language and conversation mode.';

  @override
  String get homeUnavailable =>
      'This feature is not available yet. AI chats, calls, and purchases are not available in this development build.';

  @override
  String get appTitle => 'HaloLang';

  @override
  String get homeGreeting => 'Practice a foreign language by talking with AI';

  @override
  String get mockPreview => 'UI preview · No network or storage';

  @override
  String get mockPreviewLanguage => 'Preview display language';

  @override
  String get mockScreenList => 'Screen catalog';

  @override
  String get mockNoAction =>
      'This is a UI preview. Nothing is sent, saved, purchased or deleted, and device features are not used.';

  @override
  String get mockBack => 'Back';

  @override
  String get mockHome => 'Home';

  @override
  String get mockChat => 'Chat';

  @override
  String get mockCalls => 'Calls';

  @override
  String get calendarTitle => 'Learning calendar';

  @override
  String get calendarNavigationLabel => 'Calendar';

  @override
  String get calendarPreviousMonth => 'Previous month';

  @override
  String get calendarNextMonth => 'Next month';

  @override
  String get calendarChatHeading => 'Chat';

  @override
  String get calendarCallHeading => 'Call';

  @override
  String get calendarNoFeedback => 'There is no feedback for this day yet.';

  @override
  String get calendarGenerateChatFeedback => 'Update chat feedback';

  @override
  String get calendarChatFeedbackConsent =>
      'Your recent messages from this day saved on this device will be sent to OpenAI to generate feedback. The result is stored on this device and can be deleted here.';

  @override
  String get calendarDeleteFeedback => 'Delete this day\'s feedback';

  @override
  String get calendarDeleteFeedbackConfirmation =>
      'Only this day\'s feedback result will be deleted. Conversation history will remain.';

  @override
  String get calendarUnavailable => 'Couldn\'t load calendar feedback.';

  @override
  String get calendarCallFeedbackFailed =>
      'Couldn\'t save call feedback. Retry from the call screen.';

  @override
  String get callFeedbackInsufficient =>
      'There was not enough speech in this call to generate feedback.';

  @override
  String get mockSettings => 'Settings';

  @override
  String get mockSplash => 'Splash';

  @override
  String get mockWelcome => 'Welcome!';

  @override
  String get mockHomeDescription =>
      'Start a conversation\nwith a message or a call.';

  @override
  String get mockHomeSettingsNote =>
      'Start with your selected language and conversation mode.';

  @override
  String get mockStartChat => 'Let\'s chat';

  @override
  String get mockStartCall => 'Let\'s talk';

  @override
  String get mockChatDescription => 'Relax and practice\nwith messages';

  @override
  String get mockCallDescription => 'Practice naturally\nwith your voice';

  @override
  String get mockJapanese => '日本語';

  @override
  String get mockEnglish => 'English';

  @override
  String get mockChinese => '中文';

  @override
  String get mockKorean => '한국어';

  @override
  String get mockDaily => 'Daily';

  @override
  String get mockBusiness => 'Business';

  @override
  String get mockAll => 'All';

  @override
  String get mockTutorial => 'Tutorial';

  @override
  String mockTutorialTitle(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one': 'Talk with AI,\nin another language',
      'two': 'Start with\na friendly message.',
      'three': 'Enjoy conversations\nin four languages',
      'other': 'Not fluent yet?\nThat\'s okay.',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBody(String page) {
    String _temp0 = intl.Intl.selectLogic(page, {
      'one':
          'Your conversation partner is AI.\nEnjoy a relaxed conversation, anytime.',
      'two':
          'Speaking can feel a little daunting.\nStart with a chat and take your time.',
      'three':
          'From everyday moments to business.\nExpress yourself in your chosen language.',
      'other':
          'One step at a time, at your own pace.\nStart your first conversation with HaloLang.',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialConcern(String concern) {
    String _temp0 = intl.Intl.selectLogic(concern, {
      'mistakes': 'What if I make a mistake?',
      'other': 'What if I can\'t find the words?',
    });
    return '$_temp0';
  }

  @override
  String mockTutorialBenefit(String benefit) {
    String _temp0 = intl.Intl.selectLogic(benefit, {
      'anytime': 'Chat comfortably, anytime',
      'pace': 'Enjoy learning at your own pace',
      'other': 'Build confidence, one conversation at a time',
    });
    return '$_temp0';
  }

  @override
  String mockPagePosition(int page, int total) {
    return 'Page $page of $total';
  }

  @override
  String get mockGetStarted => 'Get started';

  @override
  String get mockLegalTitle => 'Terms & Privacy Policy';

  @override
  String get mockTerms => 'Terms of Use';

  @override
  String get mockPrivacy => 'Privacy Policy';

  @override
  String get mockDocumentNotice =>
      'Layout sample only. This is not an official legal document or business disclosure.';

  @override
  String get mockTermsBody =>
      '1. About the service\nHaloLang offers text and voice conversations with AI.\n\n2. Using the service\nAI responses may be inaccurate. Do not share personal or confidential information.\n\n3. Paid plans\nPurchases and cancellations follow your store\'s procedures.\n\nThis preview does not save consent. Official terms will be reviewed before release.';

  @override
  String get mockPrivacyBody =>
      'Only the minimum necessary conversation and settings data will be handled. Official storage, retention and external AI processing policies will be confirmed before release.\n\nThis UI preview does not send entered information externally or persist it on your device.';

  @override
  String get mockAgree => 'Agree and continue';

  @override
  String get mockDisagree => 'Do not agree';

  @override
  String get mockInitialSettings => 'Initial setup';

  @override
  String get mockInitialDescription =>
      'Choose a name and language\nto start your conversation.';

  @override
  String get mockProfile => 'Profile settings';

  @override
  String get mockName => 'Name';

  @override
  String get mockNameHint => 'Enter a nickname';

  @override
  String get mockSampleName => 'Emma';

  @override
  String get mockLanguage => 'Language';

  @override
  String get mockLanguageHint =>
      'Choose the language you want to practice. This does not change the app\'s display language.';

  @override
  String get mockOccupation => 'Occupation';

  @override
  String get mockOccupationStudent => 'Student';

  @override
  String get mockOccupationEmployee => 'Employee';

  @override
  String get mockOccupationSelfEmployed => 'Self-employed';

  @override
  String get mockOccupationHomemaker => 'Homemaker';

  @override
  String get mockOccupationOther => 'Other';

  @override
  String get mockMode => 'Conversation mode';

  @override
  String get mockModeHint =>
      'Choose the kind of conversation you want to practice.';

  @override
  String get mockSelectionNotice =>
      'Selections only preview the UI. No entitlement checks or settings are saved.';

  @override
  String get mockCompleteSetup => 'Finish setup and start';

  @override
  String get mockSave => 'Save';

  @override
  String get mockPhoto => 'Change profile image';

  @override
  String get mockAI => 'AI';

  @override
  String get mockMaleVoice => 'Male voice';

  @override
  String get mockFemaleVoice => 'Female voice';

  @override
  String get mockVoiceDescription => 'Talk with AI in your chosen language.';

  @override
  String get mockRandomCall => 'Random call';

  @override
  String get mockRandomDescription => 'Start talking with a suggested voice';

  @override
  String get mockNewChat => 'New chat';

  @override
  String get mockToday => 'Today';

  @override
  String get mockYesterday => 'Yesterday';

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
      'greeting': 'Hello! How was your day?',
      'reply': 'Hi! I went to a café today.',
      'question': 'Sounds lovely. What did you order?',
      'answer': 'A latte and some cheesecake!',
      'other': 'That sounds great! Spending time at a café can be so relaxing.',
    });
    return '$_temp0';
  }

  @override
  String get mockMessageHint => 'Type a message...';

  @override
  String get mockEmoji => 'Use the keyboard to enter emoji';

  @override
  String get mockSend => 'Send';

  @override
  String get mockMore => 'More';

  @override
  String get mockDeleteConversation => 'Delete this conversation';

  @override
  String get chatDeleteConfirmation =>
      'This conversation and its messages, and all chat and call daily reviews for every date, will be deleted. Reviews including other conversations will also be deleted.';

  @override
  String get chatDeleteFailed =>
      'Deletion could not be completed. Reopen the app and check; if the conversation remains, delete it again.';

  @override
  String get chatDataSharingTitle => 'Share chat messages with AI';

  @override
  String get chatDataSharingDetail =>
      'To generate an AI reply, HaloLang sends your message and recent chat messages to OpenAI through its server. Your consent is saved on this device and will be requested again if the notice changes materially.';

  @override
  String get chatDataSharingAccept => 'Agree and send';

  @override
  String get chatPaidPlanRequired =>
      'A Standard or Premium plan is required to send messages in this chat. You can still read the history.';

  @override
  String get mockFeedback => 'Conversation reflection';

  @override
  String get mockReviewConversation => 'Reflect on this conversation';

  @override
  String get videoCallTitle => 'Call';

  @override
  String get videoCallEnded => 'Call ended';

  @override
  String get videoCallReturn => 'Back';

  @override
  String get videoCallCancel => 'Cancel';

  @override
  String get videoCallStart => 'Start call';

  @override
  String get videoCallConnecting => 'Connecting…';

  @override
  String get videoCallConnected => 'In call';

  @override
  String get videoCallEnd => 'End call';

  @override
  String get videoCallEndQuestion => 'End this call?';

  @override
  String get videoCallContinue => 'Continue';

  @override
  String get videoCallMicMute => 'Mute microphone';

  @override
  String get videoCallSendTurnAndMute => 'Send turn and mute';

  @override
  String get videoCallMicUnmute => 'Unmute microphone';

  @override
  String get videoCallSpeakerOn => 'Speaker';

  @override
  String get videoCallSpeakerOff => 'Earpiece';

  @override
  String get videoCallMicrophoneRationale =>
      'Your microphone is used for the voice conversation.';

  @override
  String get videoCallRealtimeNotice =>
      'Audio is sent directly to the OpenAI Realtime API. Safety checks run alongside the call, so AI audio may play before an issue is detected. The call will stop if an issue is detected.';

  @override
  String get videoCallQwenValidationNotice =>
      'This is a validation call. While the microphone is on, audio is sent through a validation relay on a PC to Alibaba Cloud Model Studio (Qwen Realtime, Singapore), which automatically detects when you finish speaking. Muting stops audio transmission. Qwen\'s input transcription is checked with OpenAI Moderation, and a reply is generated only if it passes. The AI reply text is also checked before the complete audio reply is played. The HaloLang relay does not store audio or conversation content (each service handles data under its own terms). Your consent is saved on this device, and we will ask again if important details change.';

  @override
  String get videoCallClosedTestNotice =>
      'During this closed test, microphone audio goes through the HaloLang relay to Alibaba Cloud Model Studio (Qwen Realtime, Singapore). OpenAI Moderation checks input transcripts and AI replies before playback. Only approved replies play. Mute to stop sending audio. Consent and call history are saved on this device.';

  @override
  String get videoCallOnDeviceNotice =>
      'Speech is recognized and synthesized on your device and is not sent externally. Recognized text is sent to OpenAI through HaloLang\'s server for safety checks and response generation. Conversation history is retained for 90 days after its last update and can be deleted in settings. Your consent is saved on this device and will be requested again if the notice changes materially.';

  @override
  String get videoCallConsentAgree => 'Agree and start call';

  @override
  String get videoCallTranslationUnavailable =>
      'Translation is currently unavailable.';

  @override
  String get videoCallMonthlyCostLimit =>
      'You have reached this month\'s call limit. You can resume at the start of next month (UTC).';

  @override
  String get videoCallConnectionFailure =>
      'Could not connect the call. Check your network and try again.';

  @override
  String get videoCallAuthorizationFailure =>
      'Calling is unavailable. Check your access permissions.';

  @override
  String get videoCallFeaturePaused =>
      'Calling is currently paused. Please try again later.';

  @override
  String get videoCallUsageLimit =>
      'You have reached the call usage limit. Please try again later.';

  @override
  String get videoCallCapacityBusy =>
      'Calling is busy right now. Please try again shortly.';

  @override
  String get videoCallUnavailable =>
      'The calling service is currently unavailable.';

  @override
  String get videoCallAudioFailure =>
      'Could not start audio. Check your microphone and speaker settings.';

  @override
  String get videoCallPermissionFailure =>
      'The call cannot start without microphone access.';

  @override
  String get videoCallPermissionPermanentlyDenied =>
      'Microphone access is not allowed. Enable it in your device settings.';

  @override
  String get videoCallOpenSettings => 'Open device settings';

  @override
  String get videoCallSessionExpired =>
      'The call ended because its session expired.';

  @override
  String get videoCallSettingsFailure =>
      'Could not open settings. Enable microphone access in your device settings.';

  @override
  String get videoCallStopUnconfirmed =>
      'The call disconnection could not be confirmed.';

  @override
  String get videoCallSafetyBlocked =>
      'The call ended after a safety issue was detected.';

  @override
  String get videoCallWaiting => 'Waiting for the AI response…';

  @override
  String get videoCallNoTranscript => 'No captions yet.';

  @override
  String get videoCallYou => 'You';

  @override
  String get videoCallAssistant => 'AI';

  @override
  String get mockEndCallQuestion => 'End this call?';

  @override
  String get mockEndCall => 'End call';

  @override
  String get mockContinue => 'Continue';

  @override
  String get mockCallTime => '03:24';

  @override
  String get mockCallPreview => 'Sample display · Not connected or recording';

  @override
  String get mockCallOriginal => 'What do you like to do on weekends?';

  @override
  String get mockCallTranslation => 'What do you like to do on weekends?';

  @override
  String get mockSubtitles => 'Subtitles';

  @override
  String get mockTranslation => 'Translation';

  @override
  String get mockUnmute => 'Unmute';

  @override
  String get mockMute => 'Mute';

  @override
  String get mockSpeaker => 'Speaker';

  @override
  String get mockCallSettings => 'Calls & reflections';

  @override
  String get mockCallFeedback => 'Reflect after calls';

  @override
  String get mockDataManagement => 'Data management';

  @override
  String get mockDeleteHistory => 'Delete all conversation history';

  @override
  String get mockResetProfile => 'Reset profile';

  @override
  String get mockDeleteAccount => 'Delete server account';

  @override
  String get mockLogin => 'Log in';

  @override
  String get accountTitle => 'Account';

  @override
  String get accountDeletionLiveDetail =>
      'This deletes your server account, chat context and related data. You lose access to server features once the request is accepted. Your profile and settings on this device are kept.';

  @override
  String get accountDeletionConfirm =>
      'I confirm deletion of my account and server data';

  @override
  String get accountDeletionPending =>
      'Your deletion request was accepted. It may take a few minutes.';

  @override
  String get accountDeletionRetrying =>
      'The server is retrying deletion. Check the status again later.';

  @override
  String get accountDeletionCompleted =>
      'Your server account and related data have been deleted.';

  @override
  String get accountDeletionUnknown =>
      'This device could not confirm a deletion request.';

  @override
  String get accountDeletionCheck => 'Check deletion status';

  @override
  String get accountDeletionClearReceipt =>
      'Clear the receipt from this device';

  @override
  String get accountDeletionRecentLogin =>
      'To delete your account, log out and log back in from the Account screen.';

  @override
  String get accountDeletionCleanupFailed =>
      'The request was accepted, but this device could not clear your login information. Check the deletion status again.';

  @override
  String get accountDeletionOperationFailed =>
      'Could not confirm the deletion status. Wait and check again.';

  @override
  String get aiReportTitle => 'Report response';

  @override
  String get aiReportDetail =>
      'Select a reason to send your report. Only the response ID and reason are sent, not your conversation.';

  @override
  String get aiReportHarmful => 'Dangerous or harmful content';

  @override
  String get aiReportSexual => 'Sexual content';

  @override
  String get aiReportHate => 'Discrimination or harassment';

  @override
  String get aiReportOther => 'Other';

  @override
  String get aiReportAccepted => 'Your report was received.';

  @override
  String get aiReportExpired => 'This response can no longer be reported.';

  @override
  String get aiReportFailed => 'Could not send your report. Please try again.';

  @override
  String get accountLoginDetail =>
      'Log in to HaloLang in your browser to use chat.';

  @override
  String get accountEmail => 'Email address';

  @override
  String get accountPassword => 'Password';

  @override
  String get accountNewPassword => 'New password';

  @override
  String get accountVerificationCode => 'Verification code';

  @override
  String get accountAuthenticatorSetup =>
      'Enter this key in your authenticator app.';

  @override
  String get accountSmsMfa => 'SMS';

  @override
  String get accountEmailMfa => 'Email';

  @override
  String get accountAuthenticatorMfa => 'Authenticator app';

  @override
  String get accountContinue => 'Continue';

  @override
  String get accountBackToLogin => 'Back to login';

  @override
  String get accountPasswordResetComplete => 'Password changed. Please log in.';

  @override
  String get accountSendResetCode => 'Send verification code';

  @override
  String get accountForgotPassword => 'Forgot password?';

  @override
  String get accountLogoutDetail =>
      'Logging out clears the chat history displayed on this device. Conversation data saved on the server is not deleted.';

  @override
  String get accountLogout => 'Log out';

  @override
  String get accountOperationFailed =>
      'Could not complete the account action. Please try again.';

  @override
  String get accountFieldsRequired => 'Please fill in the required fields.';

  @override
  String get accountSessionExpired =>
      'Your session has expired. Log in again to continue.';

  @override
  String get accountRevocationFailed =>
      'You were logged out on this device, but the server session could not be revoked.';

  @override
  String get chatServerDataSharingDetail =>
      'To generate AI replies, HaloLang sends your message and conversation context to OpenAI. HaloLang stores recent context on its server for a limited time to generate future replies. Your consent is saved on this device and will be requested again if the notice changes materially.';

  @override
  String get chatServerDeleteConfirmation =>
      'Delete this conversation and its messages from this device and the server, and all chat and call daily reviews for every date, including reviews of other conversations.';

  @override
  String get chatHistorySavedOnServer =>
      'Completed messages are stored on the server, not on this device. They are no longer available 90 days after the conversation was last updated.';

  @override
  String get chatHistoryLoadError => 'Couldn\'t load chat history.';

  @override
  String get chatHistoryRefresh => 'Refresh history';

  @override
  String get settingDeleteServerHistoryDetail =>
      'Delete chats on this device and all chat history for this account on the server. Your profile, settings, and purchases will not change.';

  @override
  String get settingServerHistoryDeleted => 'All chat history was deleted.';

  @override
  String get settingHistoryDeleteFailed =>
      'Couldn\'t finish deleting chat history. Try again.';

  @override
  String get settingHistoryDeleteSignIn =>
      'Sign in to delete chat history from the server.';

  @override
  String get mockRetention =>
      'A conversation and its feedback on the server are no longer available 90 days after the conversation was last updated. They are deleted after expiry.';

  @override
  String get mockLegalSection => 'Information';

  @override
  String get mockSubscription => 'Subscription';

  @override
  String get mockFree => 'Free';

  @override
  String get mockStandard => 'Standard';

  @override
  String get mockPremium => 'Premium';

  @override
  String get mockFreeDescription => 'An easy way to get started.';

  @override
  String get mockStandardDescription =>
      'Everyday and business chats in four languages.';

  @override
  String get mockPremiumDescription => 'Four-language chat and voice calls.';

  @override
  String get subscriptionChatConditions =>
      'Sign-in is required for all plans. No plan limits the number of chat messages, but rapid requests may be temporarily limited.';

  @override
  String get mockFreeFeatures =>
      'Everyday text chats in Japanese and English only. Free chat may be temporarily limited based on usage.';

  @override
  String get mockStandardFeatures =>
      'Everyday and business chats in Japanese, English, Simplified Chinese and Korean with the high-performance model. Male character only; voice calls are not included.';

  @override
  String get mockPremiumFeatures =>
      'Four-language everyday and business chats plus voice calls, up to 30 minutes per day and 930 minutes per month. Choose a male or female character.';

  @override
  String get mockStandardPrice => '¥1,480 / month (sample)';

  @override
  String get mockPremiumPrice => '¥2,680 / month (sample)';

  @override
  String get mockPriceNotice =>
      'Prices are proposals. Purchases are not available on this sample screen.';

  @override
  String get mockRecommended => 'Recommended';

  @override
  String get mockViewDetails => 'View details';

  @override
  String get mockPlanDetail => 'Plan details';

  @override
  String get mockContractStatus => 'Subscription status';

  @override
  String get mockContractUnverified =>
      'Unverified (this preview does not fetch subscription data)';

  @override
  String get mockPurchase => 'Purchase';

  @override
  String get subscriptionChangePlan => 'Change to this plan';

  @override
  String get mockRestore => 'Restore purchases';

  @override
  String get mockRenewalNotice =>
      'Subscriptions renew automatically. Stop renewal in your App Store or Google Play subscription settings. Restoring purchases does not restore conversation history.';

  @override
  String get subscriptionManageInStore => 'Manage subscription in the store';

  @override
  String get subscriptionRequestRefund => 'Request a refund from the store';

  @override
  String subscriptionExternalDestination(String url) {
    return 'Destination: $url';
  }

  @override
  String get subscriptionRefundNotice =>
      'The purchase store decides refund eligibility under applicable law and its process. A refund is not guaranteed.';

  @override
  String get subscriptionDeletionNotice =>
      'Deleting the app or device data does not cancel your subscription.';

  @override
  String get subscriptionStoreOpenFailed =>
      'Could not open the page. Copy the URL shown above and open it in a browser. Follow the store\'s instructions to stop renewal or request a refund.';

  @override
  String get mockCommercialLaw => 'Commercial disclosures';

  @override
  String mockLegalHeading(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': 'Seller',
      'representative': 'Representative',
      'address': 'Address',
      'contact': 'Contact',
      'price': 'Price',
      'payment': 'Payment methods',
      'delivery': 'Service availability',
      'cancellation': 'Cancellation (stop renewal)',
      'other': 'Returns & refunds',
    });
    return '$_temp0';
  }

  @override
  String mockLegalBody(String field) {
    String _temp0 = intl.Intl.selectLogic(field, {
      'seller': 'To be confirmed (sample)',
      'representative': 'To be confirmed (sample)',
      'address': 'To be confirmed (sample)',
      'contact': 'Use Contact in Settings.',
      'price': 'See the in-app subscription screen.',
      'payment': 'Apple App Store and Google Play payments.',
      'delivery': 'Official conditions will be confirmed before release.',
      'cancellation':
          'Stop automatic renewal in App Store or Google Play subscription settings.',
      'other':
          'Conditions will be reviewed against store refund rules before release.',
    });
    return '$_temp0';
  }

  @override
  String get mockContact => 'Contact';

  @override
  String get mockCategory => 'Category';

  @override
  String get mockSelect => 'Please select';

  @override
  String mockContactCategory(String category) {
    String _temp0 = intl.Intl.selectLogic(category, {
      'bug': 'Bug report',
      'purchase': 'Purchases & subscriptions',
      'account': 'Account & deletion',
      'ai': 'Report an AI response',
      'other': 'Other',
    });
    return '$_temp0';
  }

  @override
  String get mockContactBody => 'Your message';

  @override
  String get mockContactHint => 'Tell us about your enquiry';

  @override
  String get mockReplyEmail => 'Reply email (optional)';

  @override
  String get mockEmailHint => 'name@example.com';

  @override
  String get mockReplyHint =>
      'We cannot reply individually without an email address.';

  @override
  String get mockContactSafety =>
      'Do not enter passwords, authentication tokens, purchase tokens or unnecessary personal information. Conversation history and device details are not automatically sent.';

  @override
  String get contactAccepted => 'Your inquiry was received.';

  @override
  String get subscriptionPending =>
      'Waiting for the store or server to confirm your purchase.';

  @override
  String get subscriptionCanceled => 'The purchase was canceled.';

  @override
  String get subscriptionVerified => 'Your purchase was verified.';

  @override
  String get subscriptionUnverified =>
      'No active purchase could be verified for this account.';

  @override
  String subscriptionMonthlyPrice(String price) {
    return '$price per month';
  }

  @override
  String get subscriptionTrialNotice =>
      'Eligible customers receive a 3-day free trial. After the trial, the subscription renews automatically at the monthly price shown. The store determines eligibility.';

  @override
  String get subscriptionRestoreWaiting =>
      'Waiting for the store to return your purchases.';

  @override
  String get subscriptionSalesPaused =>
      'Paid plans are not on sale yet. You can still restore a previous purchase.';

  @override
  String get feedbackConsent =>
      'Your recent messages in this chat saved on this device will be sent to OpenAI for analysis. The result is stored on this device and can be deleted here or by deleting the chat. Feedback generation has its own daily allowance, separate from chat.';

  @override
  String get feedbackDeleteConfirmation =>
      'Delete this feedback without deleting the original chat.';

  @override
  String get feedbackInformational =>
      'This AI feedback is about this conversation, not your overall proficiency.';

  @override
  String get feedbackInsufficient =>
      'There isn\'t enough material for feedback. Continue chatting and try again.';

  @override
  String get feedbackPlanRequired =>
      'Generating feedback requires Standard or Premium.';

  @override
  String get feedbackUnscored => 'Not enough evidence';

  @override
  String feedbackPracticeHint(String hint) {
    String _temp0 = intl.Intl.selectLogic(hint, {
      'varyVocabulary': 'Try expressing the same idea using different words.',
      'addReason': 'Try adding a short reason.',
      'shorterSentences': 'Try splitting long sentences into shorter ones.',
      'checkGrammar': 'Check how the subject and verb work together.',
      'other': 'Try asking your partner a follow-up question.',
    });
    return '$_temp0';
  }

  @override
  String get feedbackStrength => 'Strengths observed';

  @override
  String get feedbackNextStep => 'Try next';

  @override
  String feedbackEvidenceMessage(int messageIndex) {
    return 'Evidence: message $messageIndex';
  }

  @override
  String feedbackEvidenceCallMessage(int sessionIndex, int messageIndex) {
    return 'Call $sessionIndex, message $messageIndex';
  }

  @override
  String get contactInvalid => 'Check the information you entered.';

  @override
  String get contactFailed =>
      'We couldn\'t confirm receipt. Your input is still here; you can retry without changing it.';

  @override
  String get mockAccountRetention =>
      'Server synchronisation will stop. On-device conversations and settings are retained. This preview does not submit a deletion request.';

  @override
  String get mockAccountWarning =>
      'Deleting your account does not cancel your subscription. Charges may continue. Cancel separately in App Store or Google Play to stop renewal. Purchases may need to be verified again to use paid features after deletion.';

  @override
  String get mockManageSubscription => 'Manage store subscription';

  @override
  String get mockAccountAcknowledgement =>
      'I understand that subscriptions must be cancelled separately';

  @override
  String get mockFeedbackDate => '20 November 2026, 10:30 (sample)';

  @override
  String get mockFeedbackNotice =>
      'A sample of AI-generated guidance, not an assessment of your overall language ability. No conversation has been analysed.';

  @override
  String mockFeedbackAxis(String axis) {
    String _temp0 = intl.Intl.selectLogic(axis, {
      'vocabulary': 'Vocabulary',
      'structure': 'Sentence structure',
      'clarity': 'Clarity',
      'grammar': 'Grammar use',
      'other': 'Natural expression',
    });
    return '$_temp0';
  }

  @override
  String mockScore(int value) {
    return '$value / 5';
  }

  @override
  String get mockFeedbackSummary =>
      'You expressed your ideas about everyday topics in short, clear sentences.';

  @override
  String get mockHints => 'Ideas for your next conversation';

  @override
  String get mockFeedbackHints =>
      '• Add a short reason to help the conversation grow.\n\n• Try asking your partner a question in return.';

  @override
  String get mockDeleteFeedback => 'Delete this reflection';

  @override
  String get mockErrorTitle => 'Unable to connect';

  @override
  String get mockErrorBody => 'Check your internet connection\nand try again.';

  @override
  String get mockRetry => 'Retry';

  @override
  String get chatEmpty => 'Send a message to start your conversation.';

  @override
  String get chatInputHint => 'Type a message...';

  @override
  String get chatSend => 'Send message';

  @override
  String get chatRetry => 'Retry';

  @override
  String get chatSending => 'Sending';

  @override
  String get chatStreaming => 'Generating response...';

  @override
  String get chatTypingIndicator => '...';

  @override
  String get chatMessageFailed => 'Message failed to send';

  @override
  String get chatInterrupted => 'Response interrupted';

  @override
  String get chatMessageTooLong =>
      'Messages must be 2,000 characters or fewer.';

  @override
  String get chatUnavailable =>
      'Chat is unavailable. Check the service configuration and try again.';

  @override
  String get chatInvalidInput => 'Check your message and try again.';

  @override
  String get chatSafetyBlocked =>
      'This response could not be shown for safety reasons. Please try a different message.';

  @override
  String get chatAuthenticationFailed =>
      'Your session could not be verified. Please retry.';

  @override
  String get chatAppCheckFailed =>
      'App verification failed. Restart the app and try again.';

  @override
  String get chatRateLimited => 'Too many requests. Please wait and try again.';

  @override
  String get chatQuotaExceeded => 'You have reached the usage limit.';

  @override
  String get chatFreeMonthlyBudget =>
      'This account has reached its monthly free chat allowance. Chat resumes at the start of the next month (UTC).';

  @override
  String get chatRequestConflict =>
      'Another response is in progress. Please retry.';

  @override
  String get chatTimedOut => 'The response timed out. Please retry.';

  @override
  String get chatServiceUnavailable =>
      'The service is temporarily unavailable. Please try again later.';

  @override
  String get chatNetworkError =>
      'Connection failed. Check your network and retry.';

  @override
  String get chatUnknownError => 'Something went wrong. Please retry.';

  @override
  String chatRetryAt(String time) {
    return 'You can retry after $time.';
  }

  @override
  String get chatProfileLoadError =>
      'Could not load your learning preferences.';

  @override
  String get chatListEmpty => 'No conversations yet. Start a new chat.';

  @override
  String get chatListNoMatches => 'No conversations match this filter.';

  @override
  String get chatListNoMessages => 'No messages yet';

  @override
  String get chatConversationUnavailable =>
      'This conversation is not available in your history.';

  @override
  String get chatNotSaved =>
      'Conversations are kept only while the app is running and are not saved to your device. They disappear when you close the app.';

  @override
  String get occupationSelectNotice =>
      'Optional. Your occupation type is sent to the server only when you practice occupation scenes in business conversations on a paid plan.';

  @override
  String get chatScenarioPick => 'Choose a scene';

  @override
  String get chatScenarioPickerTitle => 'Workplace scene to practice';

  @override
  String get chatScenarioRandom => 'Surprise me';

  @override
  String get chatScenarioNone => 'Regular conversation';

  @override
  String chatScenarioCounterpart(String role) {
    return 'Role: $role';
  }

  @override
  String chatScenarioGoal(String goal) {
    return 'Goal: $goal';
  }

  @override
  String get chatScenarioDisclaimer =>
      'The AI plays a fictional role and does not give professional advice.';

  @override
  String get chatScenarioNoticeTitle => 'About workplace scene practice';

  @override
  String get chatScenarioNoticeDetail =>
      'In this conversation you practice a fictional workplace scene for your occupation. Do not enter real information about customers or colleagues, confidential company information, or personal data; use made-up details instead. The AI does not give professional judgments or advice. The scenes you practice and the vocabulary you use are saved as learning records, which you can delete at any time in Settings.';

  @override
  String get chatScenarioNoticeAccept => 'Got it';

  @override
  String get settingLearningRecords => 'Learning records';

  @override
  String get learningRecordsTitle => 'Learning records';

  @override
  String get learningRecordsDescription =>
      'Records the scenes, vocabulary, and feedback hints from occupation scenario chats on Standard / Premium. Nothing new is recorded on the Free plan, but you can still view and delete existing records. Conversation text is not saved. Records are deleted automatically 180 days after last use. Deleting chat history does not delete learning records, so delete them here.';

  @override
  String get learningRecordsEmpty =>
      'No learning records yet. Choose an occupation scene in a business conversation and practice to see records here.';

  @override
  String get learningRecordsLoadFailed => 'Could not load learning records.';

  @override
  String get learningRecordsRetry => 'Retry';

  @override
  String learningRecordsPracticedScenes(int count, int total) {
    return 'Scenes practiced $count / $total';
  }

  @override
  String get learningRecordsHints => 'Feedback hints';

  @override
  String learningRecordsHintCount(int count) {
    String _temp0 = intl.Intl.pluralLogic(
      count,
      locale: localeName,
      other: '$count times',
      one: 'once',
    );
    return '$_temp0';
  }

  @override
  String learningRecordsLastUsed(String date) {
    return 'Last used: $date';
  }

  @override
  String get learningRecordsNone => 'None yet';

  @override
  String get learningRecordsCatalogUnavailable =>
      'Could not load scene and vocabulary names.';

  @override
  String get learningRecordsDelete => 'Delete this record';

  @override
  String get learningRecordsDeleteAll => 'Delete all';

  @override
  String get learningRecordsDeleteTitle => 'Delete this learning record?';

  @override
  String learningRecordsDeleteDetail(String target) {
    return 'The learning record for \"$target\" will be deleted. Chat history is not deleted.';
  }

  @override
  String get learningRecordsDeleteConfirm => 'Delete';

  @override
  String get learningRecordsDeleteFailed =>
      'Could not delete. Please try again later.';

  @override
  String get chatScenarioNotAvailable =>
      'This scene isn\'t available on your plan. Check your plan or continue with a regular conversation.';

  @override
  String learningRecordsRecordTarget(String occupation, String language) {
    return '$occupation · $language';
  }

  @override
  String get learningRecordsVocabulary => 'Vocabulary';

  @override
  String get learningRecordsVocabularyUsed => 'Used';

  @override
  String get learningRecordsVocabularyPresented => 'Shown, not used yet';

  @override
  String get learningRecordsDeleteAllTitle => 'Delete all learning records?';

  @override
  String get learningRecordsDeleteAllDetail =>
      'This cannot be undone. Chat history is not deleted.';

  @override
  String get learningRecordsDeleted => 'Learning records deleted.';

  @override
  String get learningRecordsRateLimited =>
      'Too many requests. Please wait a moment and try again.';

  @override
  String get occupationNotSelected => 'Prefer not to say';

  @override
  String get externalAiConsentTitle => 'About processing by external AI';

  @override
  String get externalAiConsentDraftNotice =>
      'This is a provisional document for development. We will ask for your consent again when the official version is published.';

  @override
  String get externalAiConsentIntro =>
      'HaloLang\'s AI conversation features send what you enter to external AI services for processing. HaloLang does not use the content you send for training or quality improvement. See the privacy policy for how external AI services handle it.';

  @override
  String get externalAiConsentSessionNotice =>
      'After you agree, we will ask for your consent again when the app restarts.';

  @override
  String get externalAiConsentChatTitle => 'Chat';

  @override
  String get externalAiConsentChatBody =>
      'Chat messages and conversation context are sent temporarily to OpenAI through our server and used for safety checks and generating responses.';

  @override
  String get externalAiConsentCallTitle => 'Voice calls (when available)';

  @override
  String get externalAiConsentCallBody =>
      'Microphone audio is sent to Qwen Realtime through a relay on AWS and used for speech recognition, response generation and speech synthesis. Transcripts and AI responses are checked for safety by OpenAI. Camera video is not sent.';

  @override
  String get externalAiConsentFeedbackTitle => 'Conversation review';

  @override
  String get externalAiConsentFeedbackBody =>
      'When a review is created, the text of the conversation is sent temporarily to OpenAI through our server and used for safety checks and generating the review.';

  @override
  String get externalAiConsentHandlingTitle => 'Storage and retention';

  @override
  String get externalAiConsentHandlingBody =>
      'We do not keep conversation content on our servers as history. External AI services may retain data for a certain period, for example to monitor abuse. See the privacy policy for details.';

  @override
  String get externalAiConsentDeclineTitle => 'If you do not agree';

  @override
  String get externalAiConsentDeclineBody =>
      'You can use the app without agreeing, but features that use AI, such as chat, voice calls and reviews, will not be available. You can agree later when you start one of these features.';

  @override
  String get externalAiConsentAccept => 'Agree';

  @override
  String get externalAiConsentDecline => 'Continue without agreeing';

  @override
  String get externalAiConsentClose => 'Go back without agreeing';

  @override
  String get externalAiConsentSaveFailed =>
      'Your answer could not be saved. Please try again.';

  @override
  String get externalAiConsentOpen => 'Review external AI processing';

  @override
  String get settingExternalAiConsent => 'External AI consent';

  @override
  String get externalAiConsentSettingsTitle => 'External AI consent';

  @override
  String get externalAiConsentSettingsDescription =>
      'You can review or withdraw consent to external AI processing here. Withdrawal stops future external AI requests for chat, calls, and reviews. Content already sent may not be recoverable. Local chat history and review results remain on this device until you delete them or their retention period expires.';

  @override
  String get externalAiConsentStatusHeading => 'Current consent status';

  @override
  String get externalAiConsentStatusAccepted => 'Consent given';

  @override
  String get externalAiConsentStatusDeclined => 'Consent not given';

  @override
  String get externalAiConsentStatusNotAnswered => 'Not answered';

  @override
  String get externalAiConsentStatusReconsentRequired =>
      'Please review your consent to external AI processing again.';

  @override
  String get externalAiConsentSettingsLoadFailed =>
      'Could not check consent status. Please try again. External AI requests are not allowed when the status cannot be checked.';

  @override
  String get externalAiConsentSettingsRetry => 'Check status again';

  @override
  String get externalAiConsentWithdraw => 'Withdraw external AI consent';

  @override
  String get externalAiConsentWithdrawn =>
      'Consent withdrawn. Future external AI requests are stopped.';

  @override
  String get chatExternalAiConsentRequired =>
      'To use chat, you need to agree to processing by external AI.';

  @override
  String get videoCallExternalAiConsentRequired =>
      'To use calls, you need to agree to processing by external AI.';
}
