import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/core/database/database_opener.dart';
import 'package:sqlite3/sqlite3.dart';

void main() {
  group('isNotADatabaseError', () {
    test('SQLITE_NOTADB のとき、true になる', () {
      expect(
        isNotADatabaseError(
          SqliteException(
            extendedResultCode: 26,
            message: 'file is not a database',
          ),
        ),
        isTrue,
      );
    });

    test('ほかの SQLite エラーや例外のとき、false になる', () {
      expect(
        isNotADatabaseError(
          SqliteException(extendedResultCode: 5, message: 'database is locked'),
        ),
        isFalse,
      );
      expect(isNotADatabaseError(StateError('other')), isFalse);
    });
  });
}
