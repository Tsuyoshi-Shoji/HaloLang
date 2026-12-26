import 'package:flutter_test/flutter_test.dart';
import 'package:halolang/app/di/dependencies.dart';
import 'package:halolang/app/di/local_validation_call_entitlement.dart';
import 'package:halolang/features/setting/data/unavailable_entitlement_repository.dart';
import 'package:halolang/features/setting/domain/entitlement_repository.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const expectedValidationAccess = bool.fromEnvironment(
    'EXPECT_VALIDATION_ACCESS',
  );

  test('通常起動では検証用の利用権を使用しない', () async {
    final dependencies = createDependencies();
    addTearDown(dependencies.reset);

    expect(
      dependencies<EntitlementRepository>(),
      isA<UnavailableEntitlementRepository>(),
    );
  }, skip: expectedValidationAccess);

  test('検証用設定ではサーバー確認付きの利用権を使用する', () async {
    final dependencies = createDependencies();
    addTearDown(dependencies.reset);

    expect(
      dependencies<EntitlementRepository>(),
      isA<LocalValidationCallEntitlement>(),
    );
  }, skip: !expectedValidationAccess);
}
