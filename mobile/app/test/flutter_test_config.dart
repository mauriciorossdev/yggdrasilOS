import 'dart:async';

import 'package:app/services/secret_store.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// Every test starts with an empty keystore, as it does with empty preferences.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    SecretStore.dropCache();
  });
  await testMain();
}
