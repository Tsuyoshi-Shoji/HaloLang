import 'package:halolang/features/calling/domain/call_history_deletion_hold_store.dart';
import 'package:halolang/features/chat/domain/ai_chat_client.dart';

class CallHistoryDeletionParticipant {
  const CallHistoryDeletionParticipant({
    required this.sealHistoryWrites,
    required this.hasUnconfirmedCall,
  });

  final Future<bool> Function() sealHistoryWrites;
  final bool Function() hasUnconfirmedCall;
}

class CallHistoryDeletionCoordinator {
  CallHistoryDeletionCoordinator(this._holdStore);

  final CallHistoryDeletionHoldStore _holdStore;
  final _participants = <Object, CallHistoryDeletionParticipant>{};
  Future<void>? _deletion;
  bool _deletionInProgress = false;

  bool get isDeleting => _deletionInProgress;

  void register(Object participant, CallHistoryDeletionParticipant callbacks) {
    _participants[participant] = callbacks;
  }

  void unregister(Object participant) {
    _participants.remove(participant);
  }

  Future<bool> canStartCall() async {
    if (_deletionInProgress) return false;
    try {
      return !await _holdStore.isBlocked();
    } on Exception {
      throw const ChatApiException(ChatFailureKind.unknown);
    }
  }

  Future<void> deleteAllHistory(Future<void> Function() deleteHistory) {
    final activeDeletion = _deletion;
    if (activeDeletion != null) return activeDeletion;

    _deletionInProgress = true;
    final deletion = _deleteAllHistory(deleteHistory).whenComplete(() {
      _deletionInProgress = false;
      _deletion = null;
    });
    _deletion = deletion;
    return deletion;
  }

  Future<void> _deleteAllHistory(Future<void> Function() deleteHistory) async {
    final participants = _participants.values.toList(growable: false);
    final List<bool> sealed;
    try {
      sealed = await Future.wait([
        for (final participant in participants) participant.sealHistoryWrites(),
      ]);
    } on Exception {
      throw const ChatApiException(ChatFailureKind.unknown);
    }
    if (sealed.any((isSealed) => !isSealed)) {
      throw const ChatApiException(ChatFailureKind.unknown);
    }

    if (participants.any((participant) => participant.hasUnconfirmedCall())) {
      try {
        await _holdStore.block();
      } on Exception {
        throw const ChatApiException(ChatFailureKind.unknown);
      }
    }
    try {
      await deleteHistory();
    } on ChatApiException {
      rethrow;
    } on Exception {
      throw const ChatApiException(ChatFailureKind.unknown);
    }
  }
}
