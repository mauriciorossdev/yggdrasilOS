import 'package:app/gateway/gateway_settings.dart';
import 'package:app/hub/device_key.dart';
import 'package:app/hub/desktop_discovery.dart';
import 'package:app/hub/hub_link.dart';
import 'package:app/profiles/connection_profile.dart';
import 'package:app/profiles/forget_connection.dart';
import 'package:app/profiles/profile_editor_screen.dart';
import 'package:app/profiles/profile_store.dart';
import 'package:app/profiles/profiles_screen.dart';
import 'package:app/services/secret_store.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

HubDesktop _desk() => HubDesktop.fromJson({
      'desktopId': 'desk-abc',
      'name': 'MacBook',
      'online': true,
      'lastSeen': 1,
      'projects': [
        {'id': 'p1', 'name': 'one', 'port': 51234},
        {'id': 'p2', 'name': 'two', 'port': 51235},
      ],
      'endpoints': {'lan': '192.168.1.20'},
      'gatewayKey': 'desk-secret',
    });

ConnectionProfile _gateway(String id, String url, String key) =>
    ConnectionProfile(id: id, name: id, type: ConnectionProfileType.gateway, baseUrl: url, apiKey: key);

/// Desktop profile ids are the millisecond they were saved in.
Future<void> _nextMillisecond() => Future<void>.delayed(const Duration(milliseconds: 5));

/// Whether [secret] is still written anywhere the app stores things.
Future<bool> _stored(String secret) async {
  final prefs = await SharedPreferences.getInstance();
  return prefs.getKeys().any((k) => '${prefs.get(k)}'.contains(secret));
}

Future<void> _noPush(String baseUrl, String apiKey) async {}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('deleting a computer also removes the copy Proyectos made of its key', () async {
    final desk = _desk();
    final profile = await saveDesktopProfile(desk, desk.projects.first, const Reached('http://192.168.1.20:51234', 'desk-secret'));

    final plan = await planForgetProfile(profile);
    expect(plan.projects, isTrue);
    expect(plan.link, isFalse);
    await forget(plan, unregister: _noPush);

    expect(await _stored('desk-secret'), isFalse);
  });

  test('deleting the connection Proyectos uses turns Proyectos off', () async {
    await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'k1'));
    await GatewaySettingsStore.use('a');

    await forget(await planForgetProfile((await ProfileStore.list()).single), unregister: _noPush);

    expect(await GatewaySettingsStore.saved(), isNull);
    expect((await GatewaySettingsStore.load()).isReady, isFalse);
  });

  test('Proyectos pointing somewhere else is left alone', () async {
    await ProfileStore.upsert(_gateway('a', 'http://192.168.1.20:1', 'k1'));
    await ProfileStore.upsert(_gateway('b', 'http://192.168.1.30:2', 'k2'));
    await GatewaySettingsStore.use('b');

    final plan = await planForgetProfile((await ProfileStore.list()).first);
    await forget(plan, unregister: _noPush);

    expect(plan.projects, isFalse);
    expect(await _stored('k1'), isFalse);
    expect((await GatewaySettingsStore.saved())?.apiKey, 'k2');
  });

  test('deleting the link server connection forgets the link too', () async {
    final assistant = await applyHubLink(HubLink('https://gw.example.com', 'hub-secret'));

    final plan = await planForgetProfile(assistant!);
    expect(plan.link, isTrue);
    await forget(plan, unregister: _noPush);

    expect(await HubStore.saved(), isNull);
    expect(await _stored('hub-secret'), isFalse);
  });

  test('forgetting a local link removes every connection carrying its key', () async {
    await applyHubLink(HubLink('http://192.168.1.20:7000', 'desk-secret', local: true));
    final desk = _desk();
    await saveDesktopProfile(desk, desk.projects[0], const Reached('http://192.168.1.20:51234', 'desk-secret'));
    await _nextMillisecond();
    await saveDesktopProfile(desk, desk.projects[1], const Reached('http://192.168.1.20:51235', 'desk-secret'));
    await ProfileStore.upsert(_gateway('other', 'http://192.168.1.99:1', 'other-secret'));

    final plan = await planForgetLink();
    expect(plan.profiles, hasLength(2));
    await forget(plan, unregister: _noPush);

    expect(await _stored('desk-secret'), isFalse);
    expect((await ProfileStore.list()).single.id, 'other');
  });

  test('a local link goes with the last connection using its key, not before', () async {
    await applyHubLink(HubLink('http://192.168.1.20:7000', 'desk-secret', local: true));
    final desk = _desk();
    final one = await saveDesktopProfile(desk, desk.projects[0], const Reached('http://192.168.1.20:51234', 'desk-secret'));
    await _nextMillisecond();
    final two = await saveDesktopProfile(desk, desk.projects[1], const Reached('http://192.168.1.20:51235', 'desk-secret'));

    await forget(await planForgetProfile(one), unregister: _noPush);
    expect(await HubStore.saved(), isNotNull);

    await forget(await planForgetProfile(two), unregister: _noPush);
    expect(await HubStore.saved(), isNull);
    expect(await _stored('desk-secret'), isFalse);
  });

  test('with its own key, a local link and that key still go with the computer', () async {
    FlutterSecureStorage.setMockInitialValues({});
    SecretStore.dropCache();
    await applyHubLink(HubLink('http://192.168.1.20:7000', 'desk-secret', local: true));
    final desk = _desk();
    final profile = await saveDesktopProfile(desk, desk.projects.first, const Reached('http://192.168.1.20:51234', 'desk-secret'));
    expect(await DeviceKeys.save('desk-abc', 'own-key'), isTrue);
    final paired = (await ProfileStore.list()).single;
    expect(paired.apiKey, 'own-key');

    final plan = await planForgetProfile(paired);
    expect(plan.link, isTrue);
    expect((await planForgetLink()).profiles.map((p) => p.id), [profile.id]);
    await forget(plan, unregister: _noPush);
    expect(await HubStore.saved(), isNull);
    expect(await DeviceKeys.read('desk-abc'), isNull);
  });

  test('forgetting a remote link names the computers that stop reconnecting', () async {
    final assistant = await applyHubLink(HubLink('https://gw.example.com', 'hub-secret'));
    final desk = _desk();
    await _nextMillisecond();
    final computer = await saveDesktopProfile(desk, desk.projects.first, const Reached('http://192.168.1.20:51234', 'desk-secret'));

    for (final plan in [await planForgetProfile(assistant!), await planForgetLink()]) {
      expect(plan.profiles.map((p) => p.id), [assistant.id]);
      expect(plan.stranded.map((p) => p.id), [computer.id]);
    }
  });

  testWidgets('editing a key changes it for Proyectos too, and the old key is gone', (tester) async {
    final profile = _gateway('a', 'http://192.168.1.20:1', 'old-secret');
    await ProfileStore.upsert(profile);
    await GatewaySettingsStore.use('a');

    await tester.pumpWidget(MaterialApp(home: ProfileEditorScreen(existing: profile)));
    await tester.enterText(find.byType(TextField).at(2), 'new-secret');
    await tester.tap(find.text('Guardar'));
    await tester.pumpAndSettle();

    expect(await _stored('old-secret'), isFalse);
    expect((await GatewaySettingsStore.saved())?.apiKey, 'new-secret');
  });

  testWidgets('the delete dialog says what else goes, and cancelling keeps everything', (tester) async {
    final desk = _desk();
    await saveDesktopProfile(desk, desk.projects.first, const Reached('http://192.168.1.20:51234', 'desk-secret'));

    await tester.pumpWidget(const MaterialApp(home: ProfilesScreen()));
    await tester.pumpAndSettle();
    await tester.tap(find.byType(PopupMenuButton<String>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Borrar'));
    await tester.pumpAndSettle();

    expect(find.textContaining('Proyectos queda sin configurar.'), findsOneWidget);
    expect(find.textContaining('Es la conexión en uso'), findsOneWidget);
    await tester.tap(find.text('Cancelar'));
    await tester.pumpAndSettle();
    expect(await ProfileStore.list(), hasLength(1));
  });
}
