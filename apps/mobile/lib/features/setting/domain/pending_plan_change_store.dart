abstract interface class PendingPlanChangeStore {
  Future<String?> read();

  Future<void> write(String value);

  Future<void> delete();
}
