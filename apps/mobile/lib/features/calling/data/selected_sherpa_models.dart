import 'dart:io';

import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/features/calling/data/sherpa_speech_input.dart';
import 'package:halolang/features/calling/data/sherpa_speech_output.dart';
import 'package:halolang/features/calling/data/voice_model_installer.dart';
import 'package:halolang/features/calling/domain/on_device_speech.dart';
import 'package:halolang/features/calling/domain/realtime_call_client.dart';
import 'package:sherpa_onnx/sherpa_onnx.dart' as sherpa;

typedef VoiceKey = ({LearningLanguage language, CallVoiceType voice});

const selectedVoiceModelFiles = <String, String>{
  'vad/silero_vad.onnx': 'silero',
  'whisper/base-encoder.int8.onnx': 'whisper',
  'whisper/base-decoder.int8.onnx': 'whisper',
  'whisper/base-tokens.txt': 'whisper',
  'kokoro/model.onnx': 'kokoro',
  'kokoro/voices.bin': 'kokoro',
  'kokoro/tokens.txt': 'kokoro',
  'kokoro/lexicon-us-en.txt': 'kokoro',
  'kokoro/lexicon-zh.txt': 'kokoro',
  'kokoro/date-zh.fst': 'kokoro',
  'kokoro/number-zh.fst': 'kokoro',
  'kokoro/phone-zh.fst': 'kokoro',
  'supertonic/duration_predictor.int8.onnx': 'supertonic',
  'supertonic/text_encoder.int8.onnx': 'supertonic',
  'supertonic/vector_estimator.int8.onnx': 'supertonic',
  'supertonic/vocoder.int8.onnx': 'supertonic',
  'supertonic/tts.json': 'supertonic',
  'supertonic/unicode_indexer.bin': 'supertonic',
  'supertonic/voice.bin': 'supertonic',
};

class SelectedSherpaModels {
  SelectedSherpaModels({
    required this.vadModel,
    required this.whisperDirectory,
    required this.kokoroDirectory,
    required this.supertonicDirectory,
    required Map<VoiceKey, int> speakerIds,
  }) : _speakerIds = Map.unmodifiable(speakerIds);

  factory SelectedSherpaModels.fromInstalled(InstalledVoiceModels installed) {
    final models = {
      for (final model in installed.manifest.models) model.id: model,
    };
    final files = {
      for (final model in installed.manifest.models)
        for (final file in model.files) file.path: model.id,
    };
    if (files.length != selectedVoiceModelFiles.length ||
        selectedVoiceModelFiles.entries.any(
          (entry) => files[entry.key] != entry.value,
        )) {
      throw StateError('必要な音声モデルが準備されていません。');
    }
    for (final (id, languages) in [
      ('silero', {'ja', 'en', 'zh', 'ko'}),
      ('whisper', {'ja', 'en', 'zh', 'ko'}),
      ('kokoro', {'en', 'zh'}),
      ('supertonic', {'ja', 'ko'}),
    ]) {
      final model = models[id];
      if (model == null || !model.languages.toSet().containsAll(languages)) {
        throw StateError('音声モデルの対応言語が不正です。');
      }
    }
    final ids = <VoiceKey, int>{};
    for (final language in LearningLanguage.values) {
      final model =
          models[language == LearningLanguage.en ||
                  language == LearningLanguage.zh
              ? 'kokoro'
              : 'supertonic'];
      for (final voice in CallVoiceType.values) {
        final id = model?.speakers['${language.name}:${voice.name}'];
        if (id == null) throw StateError('音声モデルの話者が準備されていません。');
        ids[(language: language, voice: voice)] = id;
      }
      if (ids[(language: language, voice: CallVoiceType.male)] ==
          ids[(language: language, voice: CallVoiceType.female)]) {
        throw StateError('音声モデルの話者設定が不正です。');
      }
    }
    final root = installed.directory.path;
    final selected = SelectedSherpaModels(
      vadModel: _file(_file(root, 'vad'), 'silero_vad.onnx'),
      whisperDirectory: _file(root, 'whisper'),
      kokoroDirectory: _file(root, 'kokoro'),
      supertonicDirectory: _file(root, 'supertonic'),
      speakerIds: ids,
    );
    for (final language in LearningLanguage.values) {
      for (final voice in CallVoiceType.values) {
        if (selected.selectVoice(
              RealtimeCallRequest(
                learningLanguage: language,
                conversationMode: ConversationMode.daily,
                voiceType: voice,
              ),
            ) ==
            null) {
          throw StateError('音声モデルの話者設定が不正です。');
        }
      }
    }
    return selected;
  }

  final String vadModel;
  final String whisperDirectory;
  final String kokoroDirectory;
  final String supertonicDirectory;
  final Map<VoiceKey, int> _speakerIds;

  ({SpeechInput input, SpeechOutput output}) createSpeech() {
    if (vadModel.isEmpty || whisperDirectory.isEmpty) {
      throw StateError('音声認識モデルが準備されていません。');
    }
    return (
      input: SherpaSpeechInput(
        vadModel: vadModel,
        encoder: _file(whisperDirectory, 'base-encoder.int8.onnx'),
        decoder: _file(whisperDirectory, 'base-decoder.int8.onnx'),
        tokens: _file(whisperDirectory, 'base-tokens.txt'),
      ),
      output: SherpaSpeechOutput(selectVoice),
    );
  }

  SherpaVoiceModel? selectVoice(RealtimeCallRequest request) {
    final id =
        _speakerIds[(
          language: request.learningLanguage,
          voice: request.voiceType,
        )];
    if (id == null || id < 0) return null;
    switch (request.learningLanguage) {
      case LearningLanguage.en:
      case LearningLanguage.zh:
        if (!_isKokoroSpeaker(request, id) ||
            kokoroDirectory.isEmpty ||
            kokoroDirectory.contains(',')) {
          return null;
        }
        final model = _file(kokoroDirectory, 'model.onnx');
        final voices = _file(kokoroDirectory, 'voices.bin');
        final tokens = _file(kokoroDirectory, 'tokens.txt');
        final english = _file(kokoroDirectory, 'lexicon-us-en.txt');
        final chinese = _file(kokoroDirectory, 'lexicon-zh.txt');
        // sherpa-onnx 2.x の Kokoro は lexicon のみで音素化する (espeak 不要)。
        final ruleFsts = [
          for (final name in ['date-zh.fst', 'phone-zh.fst', 'number-zh.fst'])
            _file(kokoroDirectory, name),
        ];
        return SherpaVoiceModel(
          config: sherpa.OfflineTtsConfig(
            model: sherpa.OfflineTtsModelConfig(
              kokoro: sherpa.OfflineTtsKokoroModelConfig(
                model: model,
                voices: voices,
                tokens: tokens,
                lexicon: '$english,$chinese',
              ),
              numThreads: 2,
            ),
            ruleFsts: ruleFsts.join(','),
          ),
          files: [model, voices, tokens, english, chinese, ...ruleFsts],
          generation: sherpa.OfflineTtsGenerationConfig(sid: id),
        );
      case LearningLanguage.ja:
      case LearningLanguage.ko:
        if (id > 9 || supertonicDirectory.isEmpty) return null;
        final duration = _file(
          supertonicDirectory,
          'duration_predictor.int8.onnx',
        );
        final encoder = _file(supertonicDirectory, 'text_encoder.int8.onnx');
        final estimator = _file(
          supertonicDirectory,
          'vector_estimator.int8.onnx',
        );
        final vocoder = _file(supertonicDirectory, 'vocoder.int8.onnx');
        final ttsJson = _file(supertonicDirectory, 'tts.json');
        final unicode = _file(supertonicDirectory, 'unicode_indexer.bin');
        final voices = _file(supertonicDirectory, 'voice.bin');
        return SherpaVoiceModel(
          config: sherpa.OfflineTtsConfig(
            model: sherpa.OfflineTtsModelConfig(
              supertonic: sherpa.OfflineTtsSupertonicModelConfig(
                durationPredictor: duration,
                textEncoder: encoder,
                vectorEstimator: estimator,
                vocoder: vocoder,
                ttsJson: ttsJson,
                unicodeIndexer: unicode,
                voiceStyle: voices,
              ),
              numThreads: 2,
            ),
          ),
          files: [
            duration,
            encoder,
            estimator,
            vocoder,
            ttsJson,
            unicode,
            voices,
          ],
          generation: sherpa.OfflineTtsGenerationConfig(
            sid: id,
            numSteps: 8,
            extra: {'lang': request.learningLanguage.name},
          ),
        );
    }
  }
}

bool _isKokoroSpeaker(RealtimeCallRequest request, int id) =>
    switch ((request.learningLanguage, request.voiceType)) {
      (LearningLanguage.en, CallVoiceType.female) =>
        (id >= 0 && id <= 10) || (id >= 20 && id <= 23),
      (LearningLanguage.en, CallVoiceType.male) =>
        (id >= 11 && id <= 19) || (id >= 24 && id <= 27),
      (LearningLanguage.zh, CallVoiceType.female) => id >= 45 && id <= 48,
      (LearningLanguage.zh, CallVoiceType.male) => id >= 49 && id <= 52,
      _ => false,
    };

String _file(String directory, String name) =>
    '$directory${Platform.pathSeparator}$name';
