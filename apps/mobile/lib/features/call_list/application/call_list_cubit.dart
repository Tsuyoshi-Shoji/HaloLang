import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:halolang/core/errors/result.dart';
import 'package:halolang/core/models/learning_preferences.dart';
import 'package:halolang/core/models/profile.dart';
import 'package:halolang/features/setting/application/fetch_entitlement_use_case.dart';
import 'package:halolang/features/setting/application/load_profile_use_case.dart';

enum CallListStatus { initial, loading, profileFailure, ready }

class CallListState {
  const CallListState({
    this.status = CallListStatus.initial,
    this.profile,
    this.plan,
    this.mode = ConversationMode.daily,
  });

  final CallListStatus status;
  final Profile? profile;
  final Plan? plan;
  final ConversationMode mode;

  bool get canStartCall => hasPremiumSubscription(plan);
}

class CallListCubit extends Cubit<CallListState> {
  CallListCubit(this._loadProfile, this._fetchEntitlement)
    : super(const CallListState());

  final LoadProfileUseCase _loadProfile;
  final FetchEntitlementUseCase _fetchEntitlement;

  Future<void> load() async {
    if (state.status == CallListStatus.loading) return;
    emit(const CallListState(status: CallListStatus.loading));
    final profileResult = await _loadProfile();
    if (isClosed) return;
    if (profileResult case Success(value: final Profile profile)) {
      final planResult = await _fetchEntitlement();
      if (isClosed) return;
      final plan = switch (planResult) {
        Success(value: final value) => value,
        Failure() => null,
      };
      emit(
        CallListState(
          status: CallListStatus.ready,
          profile: profile,
          plan: plan,
          mode: hasPaidSubscription(plan)
              ? profile.conversationMode
              : ConversationMode.daily,
        ),
      );
    } else {
      emit(const CallListState(status: CallListStatus.profileFailure));
    }
  }

  void selectMode(ConversationMode mode) {
    if (state.status != CallListStatus.ready ||
        (mode == ConversationMode.business && !state.canStartCall)) {
      return;
    }
    emit(
      CallListState(
        status: state.status,
        profile: state.profile,
        plan: state.plan,
        mode: mode,
      ),
    );
  }
}
