import 'dart:convert';

import 'package:app/gateway/gateway_settings.dart';
import 'package:app/gateway/projects_connection_screen.dart';
import 'package:app/profiles/connection_profile.dart';
import 'package:app/profiles/profile_store.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

const _key = 'yggdrasil_pref_gateway_settings';

ConnectionProfile _gateway(String id, String url, String key, {String? name}) =>
    ConnectionProfile(id: id, name: name ?? id, type: ConnectionProfileType.gateway, baseUrl: url, apiKey: key);

Future<void> _oldFormat({required bool enabled, required String url, String? key}) async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.setString(_key, jsonEncode({'enabled': enabled, 'baseUrl': url, 'apiKey': ?key}));
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('upgrading the old copy of an address and key', () {
    test('points at the connection that already has the same address and key', () async {
      await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'k1'));
      await _oldFormat(enabled: true, url: 'http://192.168.1.20:1/', key: 'k1');

      final settings = await GatewaySettingsStore.load();
      expect(settings.connectionId, 'a');
      expect(settings.isReady, isTrue);
      expect((await ProfileStore.list()), hasLength(1));
    });

    test('keeps Proyectos off when it was off', () async {
      await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'k1'));
      await _oldFormat(enabled: false, url: 'http://192.168.1.20:1', key: 'k1');

      final settings = await GatewaySettingsStore.load();
      expect(settings.enabled, isFalse);
      expect(settings.connectionId, 'a');
    });

    test('creates a connection, not activated for the chat, when none matches', () async {
      await ProfileStore.upsert(_gateway('chat', 'http://10.0.0.2:8787', 'kc'));
      await ProfileStore.setActiveId('chat');
      await _oldFormat(enabled: true, url: 'http://192.168.1.20:1', key: 'k1');

      final settings = await GatewaySettingsStore.load();
      expect(settings.isReady, isTrue);
      expect(settings.apiKey, 'k1');
      expect((await ProfileStore.list()), hasLength(2));
      expect(await ProfileStore.getActiveId(), 'chat');
    });

    test('does not lose a key that differs from the connection with the same address', () async {
      await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'stale'));
      await _oldFormat(enabled: true, url: 'http://192.168.1.20:1', key: 'working');

      expect((await GatewaySettingsStore.load()).apiKey, 'working');
      expect((await ProfileStore.list()).firstWhere((p) => p.id == 'a').apiKey, 'stale');
    });

    test('an empty address points at nothing', () async {
      await _oldFormat(enabled: true, url: '');
      final settings = await GatewaySettingsStore.load();
      expect(settings.connectionId, isNull);
      expect(settings.isReady, isFalse);
    });

    test('readers that overlap do not save the address twice, and the stored form has no copy of the key', () async {
      await _oldFormat(enabled: true, url: 'http://192.168.1.20:1', key: 'secret-k');

      await Future.wait([GatewaySettingsStore.load(), GatewaySettingsStore.saved(), GatewaySettingsStore.load()]);

      expect((await ProfileStore.list()), hasLength(1));
      final stored = (await SharedPreferences.getInstance()).getString(_key)!;
      expect(stored.contains('secret-k'), isFalse);
      expect(stored.contains('baseUrl'), isFalse);
    });
  });

  group('choosing the connection', () {
    test('using a connection turns Proyectos on and turning off remembers it', () async {
      await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'k1'));
      await GatewaySettingsStore.use('a');
      expect((await GatewaySettingsStore.load()).isReady, isTrue);

      await GatewaySettingsStore.turnOff();
      final off = await GatewaySettingsStore.load();
      expect(off.isReady, isFalse);
      expect(off.connectionId, 'a');
    });

    test('a deleted connection leaves Proyectos not ready instead of failing', () async {
      await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'k1'));
      await GatewaySettingsStore.use('a');
      await ProfileStore.delete('a');

      final settings = await GatewaySettingsStore.load();
      expect(settings.isReady, isFalse);
      expect(settings.connection, isNull);
    });

    test('a direct provider profile is never what Proyectos talks to', () async {
      await ProfileStore.upsert(ConnectionProfile(id: 'd', name: 'd', type: ConnectionProfileType.direct, baseUrl: 'http://x', apiKey: 'k'));
      await GatewaySettingsStore.use('d');
      expect((await GatewaySettingsStore.load()).isReady, isFalse);
    });
  });

  testWidgets('the selector lists gateway connections, picks one and can turn Proyectos off', (tester) async {
    await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'k1', name: 'Mi Mac'));
    await ProfileStore.upsert(_gateway('b', 'http://10.0.0.2:8787', 'k2', name: 'Servidor'));
    await ProfileStore.upsert(ConnectionProfile(id: 'd', name: 'Directo', type: ConnectionProfileType.direct));

    await tester.pumpWidget(const MaterialApp(home: ProjectsConnectionScreen()));
    await tester.pumpAndSettle();

    expect(find.text('Directo'), findsNothing);
    await tester.tap(find.text('Servidor'));
    await tester.pumpAndSettle();
    expect((await GatewaySettingsStore.load()).connectionId, 'b');
    expect((await GatewaySettingsStore.load()).isReady, isTrue);

    await tester.tap(find.text('Ninguna (Proyectos apagado)'));
    await tester.pumpAndSettle();
    expect((await GatewaySettingsStore.load()).isReady, isFalse);
  });
}
