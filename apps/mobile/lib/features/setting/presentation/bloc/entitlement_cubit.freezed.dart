// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'entitlement_cubit.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$EntitlementState {

 OperationStatus get status; Plan? get plan;
/// Create a copy of EntitlementState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$EntitlementStateCopyWith<EntitlementState> get copyWith => _$EntitlementStateCopyWithImpl<EntitlementState>(this as EntitlementState, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is EntitlementState&&(identical(other.status, status) || other.status == status)&&(identical(other.plan, plan) || other.plan == plan));
}


@override
int get hashCode => Object.hash(runtimeType,status,plan);

@override
String toString() {
  return 'EntitlementState(status: $status, plan: $plan)';
}


}

/// @nodoc
abstract mixin class $EntitlementStateCopyWith<$Res>  {
  factory $EntitlementStateCopyWith(EntitlementState value, $Res Function(EntitlementState) _then) = _$EntitlementStateCopyWithImpl;
@useResult
$Res call({
 OperationStatus status, Plan? plan
});




}
/// @nodoc
class _$EntitlementStateCopyWithImpl<$Res>
    implements $EntitlementStateCopyWith<$Res> {
  _$EntitlementStateCopyWithImpl(this._self, this._then);

  final EntitlementState _self;
  final $Res Function(EntitlementState) _then;

/// Create a copy of EntitlementState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') @override $Res call({Object? status = null,Object? plan = freezed,}) {
  return _then(_self.copyWith(
status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,plan: freezed == plan ? _self.plan : plan // ignore: cast_nullable_to_non_nullable
as Plan?,
  ));
}

}


/// Adds pattern-matching-related methods to [EntitlementState].
extension EntitlementStatePatterns on EntitlementState {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>(TResult Function( _EntitlementState value)?  $default,{required TResult orElse(),}){
final _that = this;
switch (_that) {
case _EntitlementState() when $default != null:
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

@optionalTypeArgs TResult map<TResult extends Object?>(TResult Function( _EntitlementState value)  $default,){
final _that = this;
switch (_that) {
case _EntitlementState():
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>(TResult? Function( _EntitlementState value)?  $default,){
final _that = this;
switch (_that) {
case _EntitlementState() when $default != null:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>(TResult Function( OperationStatus status,  Plan? plan)?  $default,{required TResult orElse(),}) {final _that = this;
switch (_that) {
case _EntitlementState() when $default != null:
return $default(_that.status,_that.plan);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>(TResult Function( OperationStatus status,  Plan? plan)  $default,) {final _that = this;
switch (_that) {
case _EntitlementState():
return $default(_that.status,_that.plan);case _:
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>(TResult? Function( OperationStatus status,  Plan? plan)?  $default,) {final _that = this;
switch (_that) {
case _EntitlementState() when $default != null:
return $default(_that.status,_that.plan);case _:
  return null;

}
}

}

/// @nodoc


class _EntitlementState implements EntitlementState {
  const _EntitlementState({this.status = OperationStatus.initial, this.plan});
  

@override@JsonKey() final  OperationStatus status;
@override final  Plan? plan;

/// Create a copy of EntitlementState
/// with the given fields replaced by the non-null parameter values.
@override @JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
_$EntitlementStateCopyWith<_EntitlementState> get copyWith => __$EntitlementStateCopyWithImpl<_EntitlementState>(this, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is _EntitlementState&&(identical(other.status, status) || other.status == status)&&(identical(other.plan, plan) || other.plan == plan));
}


@override
int get hashCode => Object.hash(runtimeType,status,plan);

@override
String toString() {
  return 'EntitlementState(status: $status, plan: $plan)';
}


}

/// @nodoc
abstract mixin class _$EntitlementStateCopyWith<$Res> implements $EntitlementStateCopyWith<$Res> {
  factory _$EntitlementStateCopyWith(_EntitlementState value, $Res Function(_EntitlementState) _then) = __$EntitlementStateCopyWithImpl;
@override @useResult
$Res call({
 OperationStatus status, Plan? plan
});




}
/// @nodoc
class __$EntitlementStateCopyWithImpl<$Res>
    implements _$EntitlementStateCopyWith<$Res> {
  __$EntitlementStateCopyWithImpl(this._self, this._then);

  final _EntitlementState _self;
  final $Res Function(_EntitlementState) _then;

/// Create a copy of EntitlementState
/// with the given fields replaced by the non-null parameter values.
@override @pragma('vm:prefer-inline') $Res call({Object? status = null,Object? plan = freezed,}) {
  return _then(_EntitlementState(
status: null == status ? _self.status : status // ignore: cast_nullable_to_non_nullable
as OperationStatus,plan: freezed == plan ? _self.plan : plan // ignore: cast_nullable_to_non_nullable
as Plan?,
  ));
}


}

// dart format on
