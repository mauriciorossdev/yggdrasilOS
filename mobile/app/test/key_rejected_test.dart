import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:app/services/connection_errors.dart';
import 'package:app/services/yggdrasil_client.dart';
import 'package:app/ui/ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// A gateway that accepts one key, like server.ts: wrong keys get UNAUTHORIZED.
class _Gateway {
  late final HttpServer server;
  String key = 'good-key';
  final List<WebSocket> sockets = [];

  String get url => 'http://127.0.0.1:${server.port}';

  Future<void> start() async {
    server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
    server.listen((request) async {
      final socket = await WebSocketTransformer.upgrade(request);
      sockets.add(socket);
      var authed = false;
      socket.listen((data) {
        final message = jsonDecode(data as String) as Map<String, dynamic>;
        if (message['method'] == 'auth') authed = message['params']['apiKey'] == key;
        socket.add(jsonEncode(authed
            ? {'id': message['id'], 'result': {'ok': true, 'echo': 'reply-secret'}}
            : {'id': message['id'], 'error': {'code': 'UNAUTHORIZED', 'message': 'no'}}));
      });
    });
  }

  Future<void> revoke() async {
    key = 'other';
    for (final socket in sockets) {
      await socket.close(4001, 'key revoked');
    }
    sockets.clear();
  }
}

Future<void> _until(bool Function() condition) async {
  for (var i = 0; i < 200 && !condition(); i++) {
    await Future<void>.delayed(const Duration(milliseconds: 25));
  }
  expect(condition(), isTrue);
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('client', () {
    late _Gateway gateway;
    YggdrasilClient? client;

    setUp(() async {
      gateway = _Gateway();
      await gateway.start();
    });

    tearDown(() async {
      client?.disconnect();
      await gateway.server.close(force: true);
    });

    test('a refused key is reported as such and waiting on it fails at once', () async {
      final c = client = YggdrasilClient(baseUrl: gateway.url, apiKey: 'wrong');
      c.connectToMirror((_) {});

      await expectLater(c.whenOpen(timeout: const Duration(seconds: 5)), throwsA(isA<KeyRejectedException>()));
      expect(c.keyRejected.value, isTrue);
      expect(c.isOpen, isFalse);
      await expectLater(c.whenOpen(), throwsA(isA<KeyRejectedException>()));
      expect(isConnectionError(const KeyRejectedException()), isTrue);
      // Some screens print the error as is.
      expect('${const KeyRejectedException()}', isNot(contains('Exception')));
    });

    test('revoking the key in use turns into "rejected" on reconnect', () async {
      final c = client = YggdrasilClient(baseUrl: gateway.url, apiKey: 'good-key');
      c.connectToMirror((_) {});
      await c.whenOpen();
      expect(c.keyRejected.value, isFalse);

      await gateway.revoke();

      await _until(() => c.keyRejected.value);
      expect(c.isOpen, isFalse);
    });

    test('nothing sent or received reaches the log', () async {
      final logged = <String>[];
      final originalDebugPrint = debugPrint;
      debugPrint = (String? message, {int? wrapWidth}) => logged.add(message ?? '');
      try {
        await runZoned(() async {
          final c = client = YggdrasilClient(baseUrl: gateway.url, apiKey: 'good-key');
          c.connectToMirror((_) {});
          await c.whenOpen();
          await c.sendMessage('message-secret');
          await gateway.revoke();
          await _until(() => c.keyRejected.value);
        }, zoneSpecification: ZoneSpecification(print: (_, _, _, line) => logged.add(line)));
      } finally {
        debugPrint = originalDebugPrint;
      }

      final all = logged.join('\n');
      expect(all, contains('4001'));
      for (final secret in ['message-secret', 'reply-secret', 'good-key', '127.0.0.1']) {
        expect(all, isNot(contains(secret)));
      }
    });
  });

  testWidgets('a secret field is hidden until asked to show', (tester) async {
    final controller = TextEditingController(text: 'abc123');
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: YggSecretField(controller: controller, label: 'Key'))));
    bool obscured() => tester.widget<TextField>(find.byType(TextField)).obscureText;

    expect(obscured(), isTrue);
    await tester.tap(find.byIcon(Icons.visibility_outlined));
    await tester.pump();
    expect(obscured(), isFalse);
    await tester.tap(find.byIcon(Icons.visibility_off_outlined));
    await tester.pump();
    expect(obscured(), isTrue);
  });
}
