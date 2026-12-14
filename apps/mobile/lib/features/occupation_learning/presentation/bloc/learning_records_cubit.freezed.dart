// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'learning_records_cubit.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$LearningRecordsState {

 OperationStatus get status; List<LearningRecord> get records; Map<Occupation, OccupationSceneCatalog> get catalogs; Set<Occupation> get failedCatalogs; LearningRecord? get deletingRecord; bool get isDeletingAll;
/// Create a copy of LearningRecordsState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$LearningRecordsStateCopyWith<LearningRecordsState> get copyWith => _$LearningRecordsStateCopyWithImpl<LearningRecordsState>(this as LearningRecordsState, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is LearningRecordsState&&(identical(other.status, status) || other.status == status)&&const DeepCollectionEquality().equals(other.records, records)&&const DeepCollectionEquality().equals(other.catalogs, catalogs)&&const DeepCollectionEquality().equals(other.failedCatalogs, failedCatalogs)&&(identical(other.deletingRecord, deletingRecord) || other.deletingRecord == deletingRecord)&&(identical(other.isDeletingAll, isDeletingAll) || other.isDeletingAll == isDeletingAll));
}


@override
int get hashCode => Object.hash(runtimeType,status,const DeepCollectionEquality().hash(records),const DeepCollectionEquality().hash(catalogs),const DeepCollectionEquality().hash(failedCatalogs),deletingRecord,isDeletingAll);

@override
String toString() {
  return 'LearningRecordsState(status: $status, records: $records, catalogs: $catalogs, failedCatalogs: $failedCatalogs, deletingRecord: $deletingRecord, isDeletingAll: $isDeletingAll)';
}


}

/// @nodoc
abstract mixin class $LearningRecordsStateCopyWith<$Res>  {
  factory $LearningRecordsStateCopyWith(LearningRecordsState value, $Res Function(LearningRecordsState) _then) = _$LearningRecordsStateCopyWithImpl;
@useResult
$Res call({
 OperationStatus status, List<LearningRecord> records, Map<Occupation, OccupationSceneCatalog> catalogs, Set<Occupation> failedCatalogs, LearningRecord? deletingRecord, bool isDeletingAll
});




}
/// @nodoc
class _$LearningRecordsStateCopyWithImpl<$Res>
    implements $LearningRecordsStateCopyWith<$Res> {
  _$LearningRecordsStateCopyWithImpl(this._self, this._then);

  final LearningRecordsState _self;
  final $Res Function(LearningRecordsState) _then;

/// Create a copy of LearningRecordsState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') @override $Res call({Object? status = null,Object? records = null,Object? catalogs = null,Object? failedCatalogs = null,Object? deletingRecord = freezed,Object? isDeletingAll = null,}) {
  return _then(_self.copyWith(
status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,records: null == records ? _self.records : records // ignore: cast_nullable_to_non_nullable
as List<LearningRecord>,catalogs: null == catalogs ? _self.catalogs : catalogs // ignore: cast_nullable_to_non_nullable
as Map<Occupation, OccupationSceneCatalog>,failedCatalogs: null == failedCatalogs ? _self.failedCatalogs : failedCatalogs // ignore: cast_nullable_to_non_nullable
as Set<Occupation>,deletingRecord: freezed == deletingRecord ? _self.deletingRecord : deletingRecord // ignore: cast_nullable_to_non_nullable
as LearningRecord?,isDeletingAll: null == isDeletingAll ? _self.isDeletingAll : isDeletingAll // ignore: cast_nullable_to_non_nullable
as bool,
  ));
}

}


/// Adds pattern-matching-related methods to [LearningRecordsState].
extension LearningRecordsStatePatterns on LearningRecordsState {
/// A variant of `map` that fallback to returning `orElse`.
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case final Subclass value:
///     return ...;
///   case _:
///     return orElse();
/// }
/// ```

@optionalTypeArgs TResult maybeMap<TResult extends Object?>(TResult Function( _LearningRecordsState value)?  $default,{required TResult orElse(),}){
final _that = this;
switch (_that) {
case _LearningRecordsState() when $default != null:
return $default(_that);case _:
  return orElse();

}
}
/// A `switch`-like method, using callbacks.
///
/// Callbacks receives the raw object, upcasted.
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case final Subclass value:
///     return ...;
///   case final Subclass2 value:
///     return ...;
/// }
/// ```

@optionalTypeArgs TResult map<TResult extends Object?>(TResult Function( _LearningRecordsState value)  $default,){
final _that = this;
switch (_that) {
case _LearningRecordsState():
return $default(_that);case _:
  throw StateError('Unexpected subclass');

}
}
/// A variant of `map` that fallback to returning `null`.
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case final Subclass value:
///     return ...;
///   case _:
///     return null;
/// }
/// ```

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>(TResult? Function( _LearningRecordsState value)?  $default,){
final _that = this;
switch (_that) {
case _LearningRecordsState() when $default != null:
return $default(_that);case _:
  return null;

}
}
/// A variant of `when` that fallback to an `orElse` callback.
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case Subclass(:final field):
///     return ...;
///   case _:
///     return orElse();
/// }
/// ```

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>(TResult Function( OperationStatus status,  List<LearningRecord> records,  Map<Occupation, OccupationSceneCatalog> catalogs,  Set<Occupation> failedCatalogs,  LearningRecord? deletingRecord,  bool isDeletingAll)?  $default,{required TResult orElse(),}) {final _that = this;
switch (_that) {
case _LearningRecordsState() when $default != null:
return $default(_that.status,_that.records,_that.catalogs,_that.failedCatalogs,_that.deletingRecord,_that.isDeletingAll);case _:
  return orElse();

}
}
/// A `switch`-like method, using callbacks.
///
/// As opposed to `map`, this offers destructuring.
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case Subclass(:final field):
///     return ...;
///   case Subclass2(:final field2):
///     return ...;
/// }
/// ```

@optionalTypeArgs TResult when<TResult extends Object?>(TResult Function( OperationStatus status,  List<LearningRecord> records,  Map<Occupation, OccupationSceneCatalog> catalogs,  Set<Occupation> failedCatalogs,  LearningRecord? deletingRecord,  bool isDeletingAll)  $default,) {final _that = this;
switch (_that) {
case _LearningRecordsState():
return $default(_that.status,_that.records,_that.catalogs,_that.failedCatalogs,_that.deletingRecord,_that.isDeletingAll);case _:
  throw StateError('Unexpected subclass');

}
}
/// A variant of `when` that fallback to returning `null`
///
/// It is equivalent to doing:
/// ```dart
/// switch (sealedClass) {
///   case Subclass(:final field):
///     return ...;
///   case _:
///     return null;
/// }
/// ```

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>(TResult? Function( OperationStatus status,  List<LearningRecord> records,  Map<Occupation, OccupationSceneCatalog> catalogs,  Set<Occupation> failedCatalogs,  LearningRecord? deletingRecord,  bool isDeletingAll)?  $default,) {final _that = this;
switch (_that) {
case _LearningRecordsState() when $default != null:
return $default(_that.status,_that.records,_that.catalogs,_that.failedCatalogs,_that.deletingRecord,_that.isDeletingAll);case _:
  return null;

}
}

}

/// @nodoc


class _LearningRecordsState extends LearningRecordsState {
  const _LearningRecordsState({this.status = OperationStatus.initial, final  List<LearningRecord> records = const <LearningRecord>[], final  Map<Occupation, OccupationSceneCatalog> catalogs = const <Occupation, OccupationSceneCatalog>{}, final  Set<Occupation> failedCatalogs = const <Occupation>{}, this.deletingRecord, this.isDeletingAll = false}): _records = records,_catalogs = catalogs,_failedCatalogs = failedCatalogs,super._();
  

@override@JsonKey() final  OperationStatus status;
 final  List<LearningRecord> _records;
@override@JsonKey() List<LearningRecord> get records {
  if (_records is EqualUnmodifiableListView) return _records;
  // ignore: implicit_dynamic_type
  return EqualUnmodifiableListView(_records);
}

 final  Map<Occupation, OccupationSceneCatalog> _catalogs;
@override@JsonKey() Map<Occupation, OccupationSceneCatalog> get catalogs {
  if (_catalogs is EqualUnmodifiableMapView) return _catalogs;
  // ignore: implicit_dynamic_type
  return EqualUnmodifiableMapView(_catalogs);
}

 final  Set<Occupation> _failedCatalogs;
@override@JsonKey() Set<Occupation> get failedCatalogs {
  if (_failedCatalogs is EqualUnmodifiableSetView) return _failedCatalogs;
  // ignore: implicit_dynamic_type
  return EqualUnmodifiableSetView(_failedCatalogs);
}

@override final  LearningRecord? deletingRecord;
@override@JsonKey() final  bool isDeletingAll;

/// Create a copy of LearningRecordsState
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
_$LearningRecordsStateCopyWith<_LearningRecordsState> get copyWith => __$LearningRecordsStateCopyWithImpl<_LearningRecordsState>(this, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is _LearningRecordsState&&(identical(other.status, status) || other.status == status)&&const DeepCollectionEquality().equals(other._records, _records)&&const DeepCollectionEquality().equals(other._catalogs, _catalogs)&&const DeepCollectionEquality().equals(other._failedCatalogs, _failedCatalogs)&&(identical(other.deletingRecord, deletingRecord) || other.deletingRecord == deletingRecord)&&(identical(other.isDeletingAll, isDeletingAll) || other.isDeletingAll == isDeletingAll));
}


@override
int get hashCode => Object.hash(runtimeType,status,const DeepCollectionEquality().hash(_records),const DeepCollectionEquality().hash(_catalogs),const DeepCollectionEquality().hash(_failedCatalogs),deletingRecord,isDeletingAll);

@override
String toString() {
  return 'LearningRecordsState(status: $status, records: $records, catalogs: $catalogs, failedCatalogs: $failedCatalogs, deletingRecord: $deletingRecord, isDeletingAll: $isDeletingAll)';
}


}

/// @nodoc
abstract mixin class _$LearningRecordsStateCopyWith<$Res> implements $LearningRecordsStateCopyWith<$Res> {
  factory _$LearningRecordsStateCopyWith(_LearningRecordsState value, $Res Function(_LearningRecordsState) _then) = __$LearningRecordsStateCopyWithImpl;
@override @useResult
$Res call({
 OperationStatus status, List<LearningRecord> records, Map<Occupation, OccupationSceneCatalog> catalogs, Set<Occupation> failedCatalogs, LearningRecord? deletingRecord, bool isDeletingAll
});




}
/// @nodoc
class __$LearningRecordsStateCopyWithImpl<$Res>
    implements _$LearningRecordsStateCopyWith<$Res> {
  __$LearningRecordsStateCopyWithImpl(this._self, this._then);

  final _LearningRecordsState _self;
  final $Res Function(_LearningRecordsState) _then;

/// Create a copy of LearningRecordsState
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? status = null,Object? records = null,Object? catalogs = null,Object? failedCatalogs = null,Object? deletingRecord = freezed,Object? isDeletingAll = null,}) {
  return _then(_LearningRecordsState(
status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,records: null == records ? _self._records : records // ignore: cast_nullable_to_non_nullable
as List<LearningRecord>,catalogs: null == catalogs ? _self._catalogs : catalogs // ignore: cast_nullable_to_non_nullable
as Map<Occupation, OccupationSceneCatalog>,failedCatalogs: null == failedCatalogs ? _self._failedCatalogs : failedCatalogs // ignore: cast_nullable_to_non_nullable
as Set<Occupation>,deletingRecord: freezed == deletingRecord ? _self.deletingRecord : deletingRecord // ignore: cast_nullable_to_non_nullable
as LearningRecord?,isDeletingAll: null == isDeletingAll ? _self.isDeletingAll : isDeletingAll // ignore: cast_nullable_to_non_nullable
as bool,
  ));
}


}

// dart format on
