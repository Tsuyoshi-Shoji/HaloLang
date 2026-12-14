part of 'learning_records_cubit.dart';

@freezed
abstract class LearningRecordsState with _$LearningRecordsState {
  const factory LearningRecordsState({
    @Default(OperationStatus.initial) OperationStatus status,
    @Default(<LearningRecord>[]) List<LearningRecord> records,
    @Default(<Occupation, OccupationSceneCatalog>{})
    Map<Occupation, OccupationSceneCatalog> catalogs,
    @Default(<Occupation>{}) Set<Occupation> failedCatalogs,
    LearningRecord? deletingRecord,
    @Default(false) bool isDeletingAll,
  }) = _LearningRecordsState;

  const LearningRecordsState._();

  bool get isDeleting => deletingRecord != null || isDeletingAll;
}
