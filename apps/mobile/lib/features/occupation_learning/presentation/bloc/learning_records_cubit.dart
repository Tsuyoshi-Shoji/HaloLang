import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:freezed_annotation/freezed_annotation.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/core/presentation/operation_status.dart';
import 'package:halolang/features/occupation_learning/domain/occupation_learning.dart';

part 'learning_records_state.dart';
part 'learning_records_cubit.freezed.dart';

enum LearningRecordsDeleteResult { deleted, rateLimited, failed, ignored }

class LearningRecordsCubit extends Cubit<LearningRecordsState> {
  LearningRecordsCubit(this._repository) : super(const LearningRecordsState());

  final OccupationLearningRepository _repository;

  Future<void> load() async {
    if (state.status == OperationStatus.loading || state.isDeleting) return;
    emit(const LearningRecordsState(status: OperationStatus.loading));
    final List<LearningRecord> records;
    try {
      records = await _repository.fetchRecords();
    } on OccupationLearningFailure {
      if (!isClosed) {
        emit(const LearningRecordsState(status: OperationStatus.failure));
      }
      return;
    }
    if (isClosed) return;
    final sorted = [...records]
      ..sort((a, b) => b.lastUsedAt.compareTo(a.lastUsedAt));
    emit(
      LearningRecordsState(status: OperationStatus.success, records: sorted),
    );
    await Future.wait(
      {for (final record in sorted) record.occupation}.map(_loadCatalog),
    );
  }

  Future<void> retryCatalog(Occupation occupation) async {
    if (!state.failedCatalogs.contains(occupation)) return;
    emit(
      state.copyWith(
        failedCatalogs: {...state.failedCatalogs}..remove(occupation),
      ),
    );
    await _loadCatalog(occupation);
  }

  Future<void> _loadCatalog(Occupation occupation) async {
    try {
      final catalog = await _repository.fetchScenes(occupation);
      if (isClosed) return;
      emit(state.copyWith(catalogs: {...state.catalogs, occupation: catalog}));
    } on OccupationLearningFailure {
      if (isClosed) return;
      emit(
        state.copyWith(failedCatalogs: {...state.failedCatalogs, occupation}),
      );
    }
  }

  Future<LearningRecordsDeleteResult> deleteRecord(
    LearningRecord record,
  ) async {
    if (state.status != OperationStatus.success || state.isDeleting) {
      return LearningRecordsDeleteResult.ignored;
    }
    emit(state.copyWith(deletingRecord: record));
    final result = await _delete(
      () =>
          _repository.deleteRecord(record.learningLanguage, record.occupation),
    );
    if (isClosed) return result;
    emit(
      state.copyWith(
        deletingRecord: null,
        records: result == LearningRecordsDeleteResult.deleted
            ? [
                for (final item in state.records)
                  if (item.learningLanguage != record.learningLanguage ||
                      item.occupation != record.occupation)
                    item,
              ]
            : state.records,
      ),
    );
    return result;
  }

  Future<LearningRecordsDeleteResult> deleteAll() async {
    if (state.status != OperationStatus.success ||
        state.isDeleting ||
        state.records.isEmpty) {
      return LearningRecordsDeleteResult.ignored;
    }
    emit(state.copyWith(isDeletingAll: true));
    final result = await _delete(_repository.deleteAllRecords);
    if (isClosed) return result;
    emit(
      state.copyWith(
        isDeletingAll: false,
        records: result == LearningRecordsDeleteResult.deleted
            ? const []
            : state.records,
      ),
    );
    return result;
  }

  Future<LearningRecordsDeleteResult> _delete(
    Future<void> Function() request,
  ) async {
    try {
      await request();
      return LearningRecordsDeleteResult.deleted;
    } on OccupationLearningFailure catch (failure) {
      return switch (failure) {
        // 既に存在しない記録は削除済みとして扱う。
        OccupationLearningFailure.notFound =>
          LearningRecordsDeleteResult.deleted,
        OccupationLearningFailure.rateLimited =>
          LearningRecordsDeleteResult.rateLimited,
        OccupationLearningFailure.unavailable =>
          LearningRecordsDeleteResult.failed,
      };
    }
  }
}
