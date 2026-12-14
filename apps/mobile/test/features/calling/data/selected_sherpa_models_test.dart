import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/selected_sherpa_models.dart';
import 'package:halolang/features/calling/data/sherpa_speech_input.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';

void main() {
  final ids = <VoiceKey, int>{
    (language: LearningLanguage.en, voice: CallVoiceType.female): 3,
    (language: LearningLanguage.en, voice: CallVoiceType.male): 11,
    (language: LearningLanguage.zh, voice: CallVoiceType.female): 45,
    (language: LearningLanguage.zh, voice: CallVoiceType.male): 49,
    (language: LearningLanguage.ja, voice: CallVoiceType.female): 0,
    (language: LearningLanguage.ja, voice: CallVoiceType.male): 5,
    (language: LearningLanguage.ko, voice: CallVoiceType.female): 0,
    (language: LearningLanguage.ko, voice: CallVoiceType.male): 5,
  };
  SelectedSherpaModels models(Map<VoiceKey, int> speakerIds) =>
      SelectedSherpaModels(
        vadModel: 'vad.onnx',
        whisperDirectory: 'whisper',
        kokoroDirectory: 'kokoro',
        supertonicDirectory: 'supertonic',
        speakerIds: speakerIds,
      );

  for (final language in LearningLanguage.values) {
    for (final voice in CallVoiceType.values) {
      for (final mode in ConversationMode.values) {
        test('$language・$voice・$mode に指定のモデルと言語と話者を選ぶ', () {
          final selected = models(ids).selectVoice(
            RealtimeCallRequest(
              learningLanguage: language,
              conversationMode: mode,
              voiceType: voice,
            ),
          );
          expect(selected, isNotNull);
          expect(
            selected!.generation.sid,
            ids[(language: language, voice: voice)],
          );
          if (language == LearningLanguage.en ||
              language == LearningLanguage.zh) {
            expect(selected.config.model.kokoro.model, endsWith('model.onnx'));
            expect(selected.config.ruleFsts.split(','), hasLength(3));
            expect(selected.files, hasLength(8));
          } else {
            expect(
              selected.config.model.supertonic.voiceStyle,
              endsWith('voice.bin'),
            );
            expect(selected.generation.extra['lang'], language.name);
            expect(selected.files, hasLength(7));
          }
        });
      }
    }
  }

  test('未設定または言語・声の種類と異なる話者は選ばない', () {
    const request = RealtimeCallRequest(
      learningLanguage: LearningLanguage.en,
      conversationMode: ConversationMode.daily,
      voiceType: CallVoiceType.male,
    );
    expect(models({}).selectVoice(request), isNull);
    expect(
      models({
        (language: LearningLanguage.en, voice: CallVoiceType.male): 3,
      }).selectVoice(request),
      isNull,
    );
  });

  test('選択モデルの認識器に多言語版 Whisper のファイルを接続する', () async {
    final speech = models(ids).createSpeech();
    final input = speech.input as SherpaSpeechInput;
    expect(input.encoder, endsWith('base-encoder.int8.onnx'));
    expect(input.decoder, endsWith('base-decoder.int8.onnx'));
    expect(input.tokens, endsWith('base-tokens.txt'));
    await input.close();
    await speech.output.close();
  });
}
