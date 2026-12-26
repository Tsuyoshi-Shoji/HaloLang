abstract interface class CallHistoryDeletionHoldStore {
  Future<bool> isBlocked();

  Future<void> block();
}
