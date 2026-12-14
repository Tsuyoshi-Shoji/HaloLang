// GENERATED CODE - DO NOT MODIFY BY HAND
// coverage:ignore-file
// ignore_for_file: type=lint
// ignore_for_file: unused_element, deprecated_member_use, deprecated_member_use_from_same_package, use_function_type_syntax_for_parameters, unnecessary_const, avoid_init_to_null, invalid_override_different_default_values_named, prefer_expression_function_bodies, annotate_overrides, invalid_annotation_target, unnecessary_question_mark

part of 'startup_bloc.dart';

// **************************************************************************
// FreezedGenerator
// **************************************************************************

// dart format off
T _$identity<T>(T value) => value;
/// @nodoc
mixin _$StartupEvent {





@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is StartupEvent);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
  return 'StartupEvent()';
}


}

/// @nodoc
class $StartupEventCopyWith<$Res>  {
$StartupEventCopyWith(StartupEvent _, $Res Function(StartupEvent) __);
}


/// Adds pattern-matching-related methods to [StartupEvent].
extension StartupEventPatterns on StartupEvent {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( StartupRequested value)?  requested,TResult Function( StartupStepCompleted value)?  stepCompleted,required TResult orElse(),}){
final _that = this;
switch (_that) {
case StartupRequested() when requested != null:
return requested(_that);case StartupStepCompleted() when stepCompleted != null:
return stepCompleted(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( StartupRequested value)  requested,required TResult Function( StartupStepCompleted value)  stepCompleted,}){
final _that = this;
switch (_that) {
case StartupRequested():
return requested(_that);case StartupStepCompleted():
return stepCompleted(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( StartupRequested value)?  requested,TResult? Function( StartupStepCompleted value)?  stepCompleted,}){
final _that = this;
switch (_that) {
case StartupRequested() when requested != null:
return requested(_that);case StartupStepCompleted() when stepCompleted != null:
return stepCompleted(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function()?  requested,TResult Function()?  stepCompleted,required TResult orElse(),}) {final _that = this;
switch (_that) {
case StartupRequested() when requested != null:
return requested();case StartupStepCompleted() when stepCompleted != null:
return stepCompleted();case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function()  requested,required TResult Function()  stepCompleted,}) {final _that = this;
switch (_that) {
case StartupRequested():
return requested();case StartupStepCompleted():
return stepCompleted();}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function()?  requested,TResult? Function()?  stepCompleted,}) {final _that = this;
switch (_that) {
case StartupRequested() when requested != null:
return requested();case StartupStepCompleted() when stepCompleted != null:
return stepCompleted();case _:
  return null;

}
}

}

/// @nodoc


class StartupRequested implements StartupEvent {
  const StartupRequested();
  






@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is StartupRequested);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
  return 'StartupEvent.requested()';
}


}




/// @nodoc


class StartupStepCompleted implements StartupEvent {
  const StartupStepCompleted();
  






@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is StartupStepCompleted);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
  return 'StartupEvent.stepCompleted()';
}


}




/// @nodoc
mixin _$StartupState {





@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is StartupState);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
  return 'StartupState()';
}


}

/// @nodoc
class $StartupStateCopyWith<$Res>  {
$StartupStateCopyWith(StartupState _, $Res Function(StartupState) __);
}


/// Adds pattern-matching-related methods to [StartupState].
extension StartupStatePatterns on StartupState {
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

@optionalTypeArgs TResult maybeMap<TResult extends Object?>({TResult Function( StartupInitializing value)?  initializing,TResult Function( StartupResolved value)?  resolved,TResult Function( StartupFailure value)?  failure,required TResult orElse(),}){
final _that = this;
switch (_that) {
case StartupInitializing() when initializing != null:
return initializing(_that);case StartupResolved() when resolved != null:
return resolved(_that);case StartupFailure() when failure != null:
return failure(_that);case _:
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

@optionalTypeArgs TResult map<TResult extends Object?>({required TResult Function( StartupInitializing value)  initializing,required TResult Function( StartupResolved value)  resolved,required TResult Function( StartupFailure value)  failure,}){
final _that = this;
switch (_that) {
case StartupInitializing():
return initializing(_that);case StartupResolved():
return resolved(_that);case StartupFailure():
return failure(_that);}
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

@optionalTypeArgs TResult? mapOrNull<TResult extends Object?>({TResult? Function( StartupInitializing value)?  initializing,TResult? Function( StartupResolved value)?  resolved,TResult? Function( StartupFailure value)?  failure,}){
final _that = this;
switch (_that) {
case StartupInitializing() when initializing != null:
return initializing(_that);case StartupResolved() when resolved != null:
return resolved(_that);case StartupFailure() when failure != null:
return failure(_that);case _:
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

@optionalTypeArgs TResult maybeWhen<TResult extends Object?>({TResult Function()?  initializing,TResult Function( StartupStep step)?  resolved,TResult Function( FailureKind failure)?  failure,required TResult orElse(),}) {final _that = this;
switch (_that) {
case StartupInitializing() when initializing != null:
return initializing();case StartupResolved() when resolved != null:
return resolved(_that.step);case StartupFailure() when failure != null:
return failure(_that.failure);case _:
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

@optionalTypeArgs TResult when<TResult extends Object?>({required TResult Function()  initializing,required TResult Function( StartupStep step)  resolved,required TResult Function( FailureKind failure)  failure,}) {final _that = this;
switch (_that) {
case StartupInitializing():
return initializing();case StartupResolved():
return resolved(_that.step);case StartupFailure():
return failure(_that.failure);}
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

@optionalTypeArgs TResult? whenOrNull<TResult extends Object?>({TResult? Function()?  initializing,TResult? Function( StartupStep step)?  resolved,TResult? Function( FailureKind failure)?  failure,}) {final _that = this;
switch (_that) {
case StartupInitializing() when initializing != null:
return initializing();case StartupResolved() when resolved != null:
return resolved(_that.step);case StartupFailure() when failure != null:
return failure(_that.failure);case _:
  return null;

}
}

}

/// @nodoc


class StartupInitializing implements StartupState {
  const StartupInitializing();
  






@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is StartupInitializing);
}


@override
int get hashCode => runtimeType.hashCode;

@override
String toString() {
  return 'StartupState.initializing()';
}


}




/// @nodoc


class StartupResolved implements StartupState {
  const StartupResolved(this.step);
  

 final  StartupStep step;

/// Create a copy of StartupState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$StartupResolvedCopyWith<StartupResolved> get copyWith => _$StartupResolvedCopyWithImpl<StartupResolved>(this, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is StartupResolved&&(identical(other.step, step) || other.step == step));
}


@override
int get hashCode => Object.hash(runtimeType,step);

@override
String toString() {
  return 'StartupState.resolved(step: $step)';
}


}

/// @nodoc
abstract mixin class $StartupResolvedCopyWith<$Res> implements $StartupStateCopyWith<$Res> {
  factory $StartupResolvedCopyWith(StartupResolved value, $Res Function(StartupResolved) _then) = _$StartupResolvedCopyWithImpl;
@useResult
$Res call({
 StartupStep step
});




}
/// @nodoc
class _$StartupResolvedCopyWithImpl<$Res>
    implements $StartupResolvedCopyWith<$Res> {
  _$StartupResolvedCopyWithImpl(this._self, this._then);

  final StartupResolved _self;
  final $Res Function(StartupResolved) _then;

/// Create a copy of StartupState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? step = null,}) {
  return _then(StartupResolved(
null == step ? _self.step : step // ignore: cast_nullable_to_non_nullable
as StartupStep,
  ));
}


}

/// @nodoc


class StartupFailure implements StartupState {
  const StartupFailure(this.failure);
  

 final  FailureKind failure;

/// Create a copy of StartupState
/// with the given fields replaced by the non-null parameter values.
@JsonKey(includeFromJson: false, includeToJson: false)
@pragma('vm:prefer-inline')
$StartupFailureCopyWith<StartupFailure> get copyWith => _$StartupFailureCopyWithImpl<StartupFailure>(this, _$identity);



@override
bool operator ==(Object other) {
  return identical(this, other) || (other.runtimeType == runtimeType&&other is StartupFailure&&(identical(other.failure, failure) || other.failure == failure));
}


@override
int get hashCode => Object.hash(runtimeType,failure);

@override
String toString() {
  return 'StartupState.failure(failure: $failure)';
}


}

/// @nodoc
abstract mixin class $StartupFailureCopyWith<$Res> implements $StartupStateCopyWith<$Res> {
  factory $StartupFailureCopyWith(StartupFailure value, $Res Function(StartupFailure) _then) = _$StartupFailureCopyWithImpl;
@useResult
$Res call({
 FailureKind failure
});




}
/// @nodoc
class _$StartupFailureCopyWithImpl<$Res>
    implements $StartupFailureCopyWith<$Res> {
  _$StartupFailureCopyWithImpl(this._self, this._then);

  final StartupFailure _self;
  final $Res Function(StartupFailure) _then;

/// Create a copy of StartupState
/// with the given fields replaced by the non-null parameter values.
@pragma('vm:prefer-inline') $Res call({Object? failure = null,}) {
  return _then(StartupFailure(
null == failure ? _self.failure : failure // ignore: cast_nullable_to_non_nullable
as FailureKind,
  ));
}


}

// dart format on
