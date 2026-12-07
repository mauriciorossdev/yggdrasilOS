import 'dart:convert';
import 'dart:io';

import 'package:app/hub/device_key.dart';
import 'package:app/services/secret_store.dart';
import 'package:app/services/yggdrasil_client.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Desk extends YggdrasilClient {
  _Desk(this.answer) : super(baseUrl: 'http://127.0.0.1:1', apiKey: 'shared');
  final Map<String, dynamic> answer;

  @override
  Future<dynamic> call(String method, Map<String, dynamic> params, {Duration? timeout}) async =>
      method == 'devices.pair.request' ? {'requestId': 'r', 'code': '012345'} : answer;
}

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    FlutterSecureStorage.setMockInitialValues({});
    SecretStore.dropCache();
  });

  test('stores the key under the desktop that issued it, and shows the code', () async {
    String? code;
    final ok = await pairWithDesktop(_Desk({'approved': true, 'key': 'own', 'desktopId': 'desk-1'}), 'Phone', (c) => code = c);
    expect(ok, isTrue);
    expect(code, '012345');
    expect(await DeviceKeys.read('desk-1'), 'own');
    // Even with no saved profile for that computer, there is a way back.
    expect(await DeviceKeys.fallback('own', revoked: true), 'shared');
  });

  test('stores nothing when rejected or when the answer does not say which desktop', () async {
    expect(await pairWithDesktop(_Desk({'approved': false}), 'Phone', (_) {}), isFalse);
    expect(await pairWithDesktop(_Desk({'approved': true, 'key': 'own'}), 'Phone', (_) {}), isFalse);
    expect(await DeviceKeys.read('desk-1'), isNull);
  });

  test('a refused key goes back to the shared one; only a revoked key is deleted', () async {
    await DeviceKeys.noteShared('desk-1', 'shared');
    await DeviceKeys.save('desk-1', 'own');

    expect(await DeviceKeys.fallback('own', revoked: false), 'shared');
    expect(DeviceKeys.notice.value, 'pair.refused');
    expect(await DeviceKeys.read('desk-1'), 'own');

    expect(await DeviceKeys.fallback('own', revoked: true), 'shared');
    expect(DeviceKeys.notice.value, 'pair.revoked');
    expect(await DeviceKeys.read('desk-1'), isNull);
  });

  test('a refused shared key is left alone', () async {
    expect(await DeviceKeys.fallback('shared', revoked: true), isNull);
  });

  test('a client open on a revoked key reconnects with the shared one', () async {
    final server = await HttpServer.bind('127.0.0.1', 0);
    final keys = <String>[];
    server.listen((request) async {
      final socket = await WebSocketTransformer.upgrade(request);
      socket.listen((data) {
        final msg = jsonDecode(data as String) as Map;
        if (msg['method'] != 'auth') return;
        final key = (msg['params'] as Map)['apiKey'] as String;
        keys.add(key);
        socket.add(jsonEncode({'id': msg['id'], 'result': {'ok': true}}));
        if (key == 'own') socket.close(4001, 'key revoked');
      });
    });
    await DeviceKeys.noteShared('desk-1', 'shared');
    await DeviceKeys.save('desk-1', 'own');
    final client = YggdrasilClient(baseUrl: 'http://127.0.0.1:${server.port}', apiKey: 'own');
    client.connectToMirror((_) {});
    for (var i = 0; i < 100 && !keys.contains('shared'); i++) {
      await Future<void>.delayed(const Duration(milliseconds: 50));
    }
    client.disconnect();
    await server.close(force: true);
    expect(keys, ['own', 'shared']);
    expect(client.apiKey, 'shared');
  });

  test('a computer that only lets paired phones in is noticed, and pairing moves the connection to the own key', () async {
    final server = await HttpServer.bind('127.0.0.1', 0);
    final keys = <String>[];
    server.listen((request) async {
      final socket = await WebSocketTransformer.upgrade(request);
      var key = '';
      socket.listen((data) {
        final msg = jsonDecode(data as String) as Map;
        Object reply = {'id': msg['id'], 'result': {'ok': true}};
        if (msg['method'] == 'auth') {
          key = (msg['params'] as Map)['apiKey'] as String;
          keys.add(key);
        } else if (msg['method'] == 'terminals.list' && key == 'shared') {
          reply = {'id': msg['id'], 'error': {'code': 'PAIRING_REQUIRED', 'message': 'pair'}};
        } else if (msg['method'] == 'devices.pair.request') {
          reply = {'id': msg['id'], 'result': {'requestId': 'r', 'code': '012345'}};
        } else if (msg['method'] == 'devices.pair.wait') {
          reply = {'id': msg['id'], 'result': {'approved': true, 'key': 'own', 'desktopId': 'desk-1'}};
        }
        socket.add(jsonEncode(reply));
      });
    });
    final client = YggdrasilClient(baseUrl: 'http://127.0.0.1:${server.port}', apiKey: 'shared');
    client.connectToMirror((_) {});
    await client.whenOpen();
    await expectLater(client.call('terminals.list', {}), throwsA(anything));
    expect(client.pairingRequired.value, isTrue);

    expect(await pairWithDesktop(client, 'Phone', (_) {}), isTrue);
    expect(client.pairingRequired.value, isFalse);
    // Waits for the new socket, which signs in with the own key.
    await client.whenOpen();
    expect(await client.call('terminals.list', {}), {'ok': true});
    expect(keys.last, 'own');
    client.disconnect();
    await server.close(force: true);
  });
}
