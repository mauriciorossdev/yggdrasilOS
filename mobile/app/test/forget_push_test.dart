import 'dart:convert';
import 'dart:io';

import 'package:app/profiles/connection_profile.dart';
import 'package:app/profiles/forget_connection.dart';
import 'package:app/profiles/profile_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

ConnectionProfile _gateway(String id, String url, {String? hubDesktopId}) => ConnectionProfile(
      id: id,
      name: id,
      type: ConnectionProfileType.gateway,
      baseUrl: url,
      apiKey: 'the-key',
      hubDesktopId: hubDesktopId,
      hubProjectId: hubDesktopId == null ? null : 'p',
    );

Future<List<String>> _forget(String id, {PushUnregister unregister = unregisterPush}) async {
  final profile = (await ProfileStore.list()).firstWhere((p) => p.id == id);
  return forget(await planForgetProfile(profile), unregister: unregister);
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({'yggdrasil_pref_device_id': 'phone-1'}));

  group('against a gateway', () {
    late HttpServer server;
    final calls = <Map<String, dynamic>>[];
    String? answerError;

    setUp(() async {
      calls.clear();
      answerError = null;
      server = await HttpServer.bind(InternetAddress.loopbackIPv4, 0);
      server.listen((request) async {
        final socket = await WebSocketTransformer.upgrade(request);
        socket.listen((data) {
          final message = jsonDecode(data as String) as Map<String, dynamic>;
          calls.add(message);
          final failed = message['method'] != 'auth' && answerError != null;
          socket.add(jsonEncode(failed
              ? {'id': message['id'], 'error': {'code': 'INTERNAL', 'message': answerError}}
              : {'id': message['id'], 'result': {'ok': true}}));
        });
      });
    });

    tearDown(() => server.close(force: true));

    test('forgetting a connection asks it to stop notifying this phone', () async {
      await ProfileStore.upsert(_gateway('a', 'http://127.0.0.1:${server.port}'));

      expect(await _forget('a'), isEmpty);

      expect(calls.map((c) => c['method']), ['auth', 'push.unregister']);
      expect(calls.first['params']['apiKey'], 'the-key');
      expect(calls.last['params']['deviceId'], 'phone-1');
    });

    test('a gateway without notifications is not reported as a failure', () async {
      answerError = 'push is not available on this gateway';
      await ProfileStore.upsert(_gateway('a', 'http://127.0.0.1:${server.port}'));

      expect(await _forget('a'), isEmpty);
    });

    test('a server that cannot be told is named, and its key is removed anyway', () async {
      answerError = 'boom';
      await ProfileStore.upsert(_gateway('a', 'http://127.0.0.1:${server.port}'));

      expect(await _forget('a'), ['a']);
      expect(await ProfileStore.list(), isEmpty);
    });
  });

  test('the live connection is dropped before any server is told', () async {
    await ProfileStore.upsert(_gateway('a', 'http://gw.local'));
    final order = <String>[];

    final profile = (await ProfileStore.list()).single;
    await forget(
      await planForgetProfile(profile),
      unregister: (url, key) async => order.add('unregister'),
      onRemoved: () async {
        await Future<void>.delayed(const Duration(milliseconds: 20));
        order.add('dropped');
      },
    );

    expect(order, ['dropped', 'unregister']);
  });

  test('a server another connection still uses keeps notifying', () async {
    await ProfileStore.upsert(_gateway('a', 'http://gw.local'));
    await ProfileStore.upsert(_gateway('b', 'http://gw.local/'));
    final told = <String>[];

    await _forget('a', unregister: (url, key) async => told.add(url));

    expect(told, isEmpty);
  });

  test('a computer that is switched off is not worth a warning', () async {
    await ProfileStore.upsert(_gateway('pc', 'http://192.168.1.20:1', hubDesktopId: 'd'));

    expect(await _forget('pc', unregister: (_, _) async => throw StateError('connection closed')), isEmpty);
  });
}
