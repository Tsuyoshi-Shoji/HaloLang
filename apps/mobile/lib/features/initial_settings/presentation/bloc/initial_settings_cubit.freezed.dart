// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'initial_settings_cubit.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$InitialSettingsState {

 String get name; LearningLanguage get language; ConversationMode get mode; Occupation? get occupation; bool get nameHasError; OperationStatus get status; FailureKind? get failure;
/// Create a copy of InitialSettingsState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$InitialSettingsStateCopyWith<InitialSettingsState> get copyWith => _$InitialSettingsStateCopyWithImpl<InitialSettingsState>(this as InitialSettingsState, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is InitialSettingsState&&(identical(other.name, name) || other.name == name)&&(identical(other.language, language) || other.language == language)&&(identical(other.mode, mode) || other.mode == mode)&&(identical(other.occupation, occupation) || other.occupation == occupation)&&(identical(other.nameHasError, nameHasError) || other.nameHasError == nameHasError)&&(identical(other.status, status) || other.status == status)&&(identical(other.failure, failure) || other.failure == failure));
}


@override
int get hashCode => Object.hash(runtimeType,name,language,mode,occupation,nameHasError,status,failure);



}

/// @nodoc
abstract mixin class $InitialSettingsStateCopyWith<$Res>  {
  factory $InitialSettingsStateCopyWith(InitialSettingsState value, $Res Function(InitialSettingsState) _then) = _$InitialSettingsStateCopyWithImpl;
@useResult
$Res call({
 String name, LearningLanguage language, ConversationMode mode, Occupation? occupation, bool nameHasError, OperationStatus status, FailureKind? failure
});




}
/// @nodoc
class _$InitialSettingsStateCopyWithImpl<$Res>
    implements $InitialSettingsStateCopyWith<$Res> {
  _$InitialSettingsStateCopyWithImpl(this._self, this._then);

  final InitialSettingsState _self;
  final $Res Function(InitialSettingsState) _then;

/// Create a copy of InitialSettingsState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') @override $Res call({Object? name = null,Object? language = null,Object? mode = null,Object? occupation = freezed,Object? nameHasError = null,Object? status = null,Object? failure = freezed,}) {
  return _then(_self.copyWith(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,language: null == language ? _self.language : language // ignore: cast_nullable_to_non_nullable
as LearningLanguage,mode: null == mode ? _self.mode : mode // ignore: cast_nullable_to_non_nullable
as ConversationMode,occupation: freezed == occupation ? _self.occupation : occupation // ignore: cast_nullable_to_non_nullable
as Occupation?,nameHasError: null == nameHasError ? _self.nameHasError : nameHasError // ignore: cast_nullable_to_non_nullable
as bool,status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,failure: freezed == failure ? _self.failure : failure // ignore: cast_nullable_to_non_nullable
as FailureKind?,
  ));
}

}


/// Adds pattern-matching-related methods to [InitialSettingsState].
extension InitialSettingsStatePatterns on InitialSettingsState {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>(TResult Function( _InitialSettingsState value)?  $default,{required TResult orElse(),}){
final _that = this;
switch (_that) {
case _InitialSettingsState() when $default != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>(TResult Function( _InitialSettingsState value)  $default,){
final _that = this;
switch (_that) {
case _InitialSettingsState():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>(TResult? Function( _InitialSettingsState value)?  $default,){
final _that = this;
switch (_that) {
case _InitialSettingsState() when $default != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>(TResult Function( String name,  LearningLanguage language,  ConversationMode mode,  Occupation? occupation,  bool nameHasError,  OperationStatus status,  FailureKind? failure)?  $default,{required TResult orElse(),}) {final _that = this;
switch (_that) {
case _InitialSettingsState() when $default != null:
return $default(_that.name,_that.language,_that.mode,_that.occupation,_that.nameHasError,_that.status,_that.failure);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>(TResult Function( String name,  LearningLanguage language,  ConversationMode mode,  Occupation? occupation,  bool nameHasError,  OperationStatus status,  FailureKind? failure)  $default,) {final _that = this;
switch (_that) {
case _InitialSettingsState():
return $default(_that.name,_that.language,_that.mode,_that.occupation,_that.nameHasError,_that.status,_that.failure);case _:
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>(TResult? Function( String name,  LearningLanguage language,  ConversationMode mode,  Occupation? occupation,  bool nameHasError,  OperationStatus status,  FailureKind? failure)?  $default,) {final _that = this;
switch (_that) {
case _InitialSettingsState() when $default != null:
return $default(_that.name,_that.language,_that.mode,_that.occupation,_that.nameHasError,_that.status,_that.failure);case _:
  return null;

}
}

}

/// @nodoc


class _InitialSettingsState implements InitialSettingsState {
  const _InitialSettingsState({this.name = '', this.language = LearningLanguage.en, this.mode = ConversationMode.daily, this.occupation, this.nameHasError = false, this.status = OperationStatus.initial, this.failure});
  

@override@JsonKey() final  String name;
@override@JsonKey() final  LearningLanguage language;
@override@JsonKey() final  ConversationMode mode;
@override final  Occupation? occupation;
@override@JsonKey() final  bool nameHasError;
@override@JsonKey() final  OperationStatus status;
@override final  FailureKind? failure;

/// Create a copy of InitialSettingsState
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
_$InitialSettingsStateCopyWith<_InitialSettingsState> get copyWith => __$InitialSettingsStateCopyWithImpl<_InitialSettingsState>(this, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is _InitialSettingsState&&(identical(other.name, name) || other.name == name)&&(identical(other.language, language) || other.language == language)&&(identical(other.mode, mode) || other.mode == mode)&&(identical(other.occupation, occupation) || other.occupation == occupation)&&(identical(other.nameHasError, nameHasError) || other.nameHasError == nameHasError)&&(identical(other.status, status) || other.status == status)&&(identical(other.failure, failure) || other.failure == failure));
}


@override
int get hashCode => Object.hash(runtimeType,name,language,mode,occupation,nameHasError,status,failure);



}

/// @nodoc
abstract mixin class _$InitialSettingsStateCopyWith<$Res> implements $InitialSettingsStateCopyWith<$Res> {
  factory _$InitialSettingsStateCopyWith(_InitialSettingsState value, $Res Function(_InitialSettingsState) _then) = __$InitialSettingsStateCopyWithImpl;
@override @useResult
$Res call({
 String name, LearningLanguage language, ConversationMode mode, Occupation? occupation, bool nameHasError, OperationStatus status, FailureKind? failure
});




}
/// @nodoc
class __$InitialSettingsStateCopyWithImpl<$Res>
    implements _$InitialSettingsStateCopyWith<$Res> {
  __$InitialSettingsStateCopyWithImpl(this._self, this._then);

  final _InitialSettingsState _self;
  final $Res Function(_InitialSettingsState) _then;

/// Create a copy of InitialSettingsState
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? name = null,Object? language = null,Object? mode = null,Object? occupation = freezed,Object? nameHasError = null,Object? status = null,Object? failure = freezed,}) {
  return _then(_InitialSettingsState(
name: null == name ? _self.name : name // ignore: cast_nullable_to_non_nullable
as String,language: null == language ? _self.language : language // ignore: cast_nullable_to_non_nullable
as LearningLanguage,mode: null == mode ? _self.mode : mode // ignore: cast_nullable_to_non_nullable
as ConversationMode,occupation: freezed == occupation ? _self.occupation : occupation // ignore: cast_nullable_to_non_nullable
as Occupation?,nameHasError: null == nameHasError ? _self.nameHasError : nameHasError // ignore: cast_nullable_to_non_nullable
as bool,status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,failure: freezed == failure ? _self.failure : failure // ignore: cast_nullable_to_non_nullable
as FailureKind?,
  ));
}


}

// dart format on
