import 'dart:async';

import 'package:app/services/secret_store.dart';
import 'package:app/update/update_checker.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// Every test starts with an empty keystore, as it does with empty preferences.
Future<void> testExecutable(FutureOr<void> Function() testMain) async {
  setUp(() {
    FlutterSecureStorage.setMockInitialValues({});
    SecretStore.dropCache();
    UpdateChecker.autoStart = false; // the home screen must not go to the network in tests
  });
  await testMain();
}
