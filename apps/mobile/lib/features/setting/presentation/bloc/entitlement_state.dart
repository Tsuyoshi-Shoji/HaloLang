part of 'entitlement_cubit.dart';

@freezed
abstract class EntitlementState with _$EntitlementState {
  const factory EntitlementState({
    @Default(OperationStatus.initial) OperationStatus status,
    Plan? plan,
  }) = _EntitlementState;
}
