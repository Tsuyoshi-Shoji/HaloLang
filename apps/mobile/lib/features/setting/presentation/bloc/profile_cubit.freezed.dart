// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'profile_cubit.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$ProfileState {

 OperationStatus get status; Profile? get original; Profile? get draft; String? get originalPhoto; String? get draftPhoto; bool get isPickingPhoto; FailureKind? get photoFailure; bool get isSaving; bool get saved; FailureKind? get failure;
/// Create a copy of ProfileState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$ProfileStateCopyWith<ProfileState> get copyWith => _$ProfileStateCopyWithImpl<ProfileState>(this as ProfileState, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is ProfileState&&(identical(other.status, status) || other.status == status)&&(identical(other.original, original) || other.original == original)&&(identical(other.draft, draft) || other.draft == draft)&&(identical(other.originalPhoto, originalPhoto) || other.originalPhoto == originalPhoto)&&(identical(other.draftPhoto, draftPhoto) || other.draftPhoto == draftPhoto)&&(identical(other.isPickingPhoto, isPickingPhoto) || other.isPickingPhoto == isPickingPhoto)&&(identical(other.photoFailure, photoFailure) || other.photoFailure == photoFailure)&&(identical(other.isSaving, isSaving) || other.isSaving == isSaving)&&(identical(other.saved, saved) || other.saved == saved)&&(identical(other.failure, failure) || other.failure == failure));
}


@override
int get hashCode => Object.hash(runtimeType,status,original,draft,originalPhoto,draftPhoto,isPickingPhoto,photoFailure,isSaving,saved,failure);

@override
String toString() {
  return 'ProfileState(status: $status, original: $original, draft: $draft, originalPhoto: $originalPhoto, draftPhoto: $draftPhoto, isPickingPhoto: $isPickingPhoto, photoFailure: $photoFailure, isSaving: $isSaving, saved: $saved, failure: $failure)';
}


}

/// @nodoc
abstract mixin class $ProfileStateCopyWith<$Res>  {
  factory $ProfileStateCopyWith(ProfileState value, $Res Function(ProfileState) _then) = _$ProfileStateCopyWithImpl;
@useResult
$Res call({
 OperationStatus status, Profile? original, Profile? draft, String? originalPhoto, String? draftPhoto, bool isPickingPhoto, FailureKind? photoFailure, bool isSaving, bool saved, FailureKind? failure
});




}
/// @nodoc
class _$ProfileStateCopyWithImpl<$Res>
    implements $ProfileStateCopyWith<$Res> {
  _$ProfileStateCopyWithImpl(this._self, this._then);

  final ProfileState _self;
  final $Res Function(ProfileState) _then;

/// Create a copy of ProfileState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') @override $Res call({Object? status = null,Object? original = freezed,Object? draft = freezed,Object? originalPhoto = freezed,Object? draftPhoto = freezed,Object? isPickingPhoto = null,Object? photoFailure = freezed,Object? isSaving = null,Object? saved = null,Object? failure = freezed,}) {
  return _then(_self.copyWith(
status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,original: freezed == original ? _self.original : original // ignore: cast_nullable_to_non_nullable
as Profile?,draft: freezed == draft ? _self.draft : draft // ignore: cast_nullable_to_non_nullable
as Profile?,originalPhoto: freezed == originalPhoto ? _self.originalPhoto : originalPhoto // ignore: cast_nullable_to_non_nullable
as String?,draftPhoto: freezed == draftPhoto ? _self.draftPhoto : draftPhoto // ignore: cast_nullable_to_non_nullable
as String?,isPickingPhoto: null == isPickingPhoto ? _self.isPickingPhoto : isPickingPhoto // ignore: cast_nullable_to_non_nullable
as bool,photoFailure: freezed == photoFailure ? _self.photoFailure : photoFailure // ignore: cast_nullable_to_non_nullable
as FailureKind?,isSaving: null == isSaving ? _self.isSaving : isSaving // ignore: cast_nullable_to_non_nullable
as bool,saved: null == saved ? _self.saved : saved // ignore: cast_nullable_to_non_nullable
as bool,failure: freezed == failure ? _self.failure : failure // ignore: cast_nullable_to_non_nullable
as FailureKind?,
  ));
}

}


/// Adds pattern-matching-related methods to [ProfileState].
extension ProfileStatePatterns on ProfileState {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>(TResult Function( _ProfileState value)?  $default,{required TResult orElse(),}){
final _that = this;
switch (_that) {
case _ProfileState() when $default != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>(TResult Function( _ProfileState value)  $default,){
final _that = this;
switch (_that) {
case _ProfileState():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>(TResult? Function( _ProfileState value)?  $default,){
final _that = this;
switch (_that) {
case _ProfileState() when $default != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>(TResult Function( OperationStatus status,  Profile? original,  Profile? draft,  String? originalPhoto,  String? draftPhoto,  bool isPickingPhoto,  FailureKind? photoFailure,  bool isSaving,  bool saved,  FailureKind? failure)?  $default,{required TResult orElse(),}) {final _that = this;
switch (_that) {
case _ProfileState() when $default != null:
return $default(_that.status,_that.original,_that.draft,_that.originalPhoto,_that.draftPhoto,_that.isPickingPhoto,_that.photoFailure,_that.isSaving,_that.saved,_that.failure);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>(TResult Function( OperationStatus status,  Profile? original,  Profile? draft,  String? originalPhoto,  String? draftPhoto,  bool isPickingPhoto,  FailureKind? photoFailure,  bool isSaving,  bool saved,  FailureKind? failure)  $default,) {final _that = this;
switch (_that) {
case _ProfileState():
return $default(_that.status,_that.original,_that.draft,_that.originalPhoto,_that.draftPhoto,_that.isPickingPhoto,_that.photoFailure,_that.isSaving,_that.saved,_that.failure);case _:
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>(TResult? Function( OperationStatus status,  Profile? original,  Profile? draft,  String? originalPhoto,  String? draftPhoto,  bool isPickingPhoto,  FailureKind? photoFailure,  bool isSaving,  bool saved,  FailureKind? failure)?  $default,) {final _that = this;
switch (_that) {
case _ProfileState() when $default != null:
return $default(_that.status,_that.original,_that.draft,_that.originalPhoto,_that.draftPhoto,_that.isPickingPhoto,_that.photoFailure,_that.isSaving,_that.saved,_that.failure);case _:
  return null;

}
}

}

/// @nodoc


class _ProfileState implements ProfileState {
  const _ProfileState({this.status = OperationStatus.initial, this.original, this.draft, this.originalPhoto, this.draftPhoto, this.isPickingPhoto = false, this.photoFailure, this.isSaving = false, this.saved = false, this.failure});
  

@override@JsonKey() final  OperationStatus status;
@override final  Profile? original;
@override final  Profile? draft;
@override final  String? originalPhoto;
@override final  String? draftPhoto;
@override@JsonKey() final  bool isPickingPhoto;
@override final  FailureKind? photoFailure;
@override@JsonKey() final  bool isSaving;
@override@JsonKey() final  bool saved;
@override final  FailureKind? failure;

/// Create a copy of ProfileState
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
_$ProfileStateCopyWith<_ProfileState> get copyWith => __$ProfileStateCopyWithImpl<_ProfileState>(this, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is _ProfileState&&(identical(other.status, status) || other.status == status)&&(identical(other.original, original) || other.original == original)&&(identical(other.draft, draft) || other.draft == draft)&&(identical(other.originalPhoto, originalPhoto) || other.originalPhoto == originalPhoto)&&(identical(other.draftPhoto, draftPhoto) || other.draftPhoto == draftPhoto)&&(identical(other.isPickingPhoto, isPickingPhoto) || other.isPickingPhoto == isPickingPhoto)&&(identical(other.photoFailure, photoFailure) || other.photoFailure == photoFailure)&&(identical(other.isSaving, isSaving) || other.isSaving == isSaving)&&(identical(other.saved, saved) || other.saved == saved)&&(identical(other.failure, failure) || other.failure == failure));
}


@override
int get hashCode => Object.hash(runtimeType,status,original,draft,originalPhoto,draftPhoto,isPickingPhoto,photoFailure,isSaving,saved,failure);

@override
String toString() {
  return 'ProfileState(status: $status, original: $original, draft: $draft, originalPhoto: $originalPhoto, draftPhoto: $draftPhoto, isPickingPhoto: $isPickingPhoto, photoFailure: $photoFailure, isSaving: $isSaving, saved: $saved, failure: $failure)';
}


}

/// @nodoc
abstract mixin class _$ProfileStateCopyWith<$Res> implements $ProfileStateCopyWith<$Res> {
  factory _$ProfileStateCopyWith(_ProfileState value, $Res Function(_ProfileState) _then) = __$ProfileStateCopyWithImpl;
@override @useResult
$Res call({
 OperationStatus status, Profile? original, Profile? draft, String? originalPhoto, String? draftPhoto, bool isPickingPhoto, FailureKind? photoFailure, bool isSaving, bool saved, FailureKind? failure
});




}
/// @nodoc
class __$ProfileStateCopyWithImpl<$Res>
    implements _$ProfileStateCopyWith<$Res> {
  __$ProfileStateCopyWithImpl(this._self, this._then);

  final _ProfileState _self;
  final $Res Function(_ProfileState) _then;

/// Create a copy of ProfileState
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? status = null,Object? original = freezed,Object? draft = freezed,Object? originalPhoto = freezed,Object? draftPhoto = freezed,Object? isPickingPhoto = null,Object? photoFailure = freezed,Object? isSaving = null,Object? saved = null,Object? failure = freezed,}) {
  return _then(_ProfileState(
status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,original: freezed == original ? _self.original : original // ignore: cast_nullable_to_non_nullable
as Profile?,draft: freezed == draft ? _self.draft : draft // ignore: cast_nullable_to_non_nullable
as Profile?,originalPhoto: freezed == originalPhoto ? _self.originalPhoto : originalPhoto // ignore: cast_nullable_to_non_nullable
as String?,draftPhoto: freezed == draftPhoto ? _self.draftPhoto : draftPhoto // ignore: cast_nullable_to_non_nullable
as String?,isPickingPhoto: null == isPickingPhoto ? _self.isPickingPhoto : isPickingPhoto // ignore: cast_nullable_to_non_nullable
as bool,photoFailure: freezed == photoFailure ? _self.photoFailure : photoFailure // ignore: cast_nullable_to_non_nullable
as FailureKind?,isSaving: null == isSaving ? _self.isSaving : isSaving // ignore: cast_nullable_to_non_nullable
as bool,saved: null == saved ? _self.saved : saved // ignore: cast_nullable_to_non_nullable
as bool,failure: freezed == failure ? _self.failure : failure // ignore: cast_nullable_to_non_nullable
as FailureKind?,
  ));
}


}

// dart format on
