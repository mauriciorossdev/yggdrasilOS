import 'dart:convert';

import 'package:app/hub/hub_link.dart';
import 'package:app/local_projects/local_companion_settings.dart';
import 'package:app/pi/pi_settings.dart';
import 'package:app/profiles/connection_profile.dart';
import 'package:app/profiles/profile_store.dart';
import 'package:app/services/secret_store.dart';
import 'package:app/voice/tts_settings.dart';
import 'package:flutter/services.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_secure_storage_platform_interface/flutter_secure_storage_platform_interface.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:plugin_platform_interface/plugin_platform_interface.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Everything SharedPreferences holds, as one string.
Future<String> _prefsText() async {
  final prefs = await SharedPreferences.getInstance();
  return jsonEncode({for (final k in prefs.getKeys()) k: prefs.get(k)});
}

Future<Map<String, String>> _vault() => const FlutterSecureStorage().readAll();

ConnectionProfile _gateway(String id, String key) =>
    ConnectionProfile(id: id, name: id, type: ConnectionProfileType.gateway, baseUrl: 'http://192.168.1.20:1', apiKey: key);

/// A keystore that refuses everything, as on a device whose keystore is broken.
class _BrokenKeystore extends FlutterSecureStoragePlatform with MockPlatformInterfaceMixin {
  @override
  Future<String?> read({required String key, required Map<String, String> options}) => throw PlatformException(code: 'broken');
  @override
  Future<void> write({required String key, required String value, required Map<String, String> options}) => throw PlatformException(code: 'broken');
  @override
  Future<void> delete({required String key, required Map<String, String> options}) => throw PlatformException(code: 'broken');
  @override
  Future<bool> containsKey({required String key, required Map<String, String> options}) => throw PlatformException(code: 'broken');
  @override
  Future<Map<String, String>> readAll({required Map<String, String> options}) => throw PlatformException(code: 'broken');
  @override
  Future<void> deleteAll({required Map<String, String> options}) => throw PlatformException(code: 'broken');
}

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  group('connection keys', () {
    test('are kept in the secret store, not in preferences, and still come back', () async {
      await ProfileStore.upsert(_gateway('a', 'secret-a'));

      expect(await _prefsText(), isNot(contains('secret-a')));
      expect((await _vault()).values, contains('secret-a'));
      expect((await ProfileStore.list()).single.apiKey, 'secret-a');
    });

    test('moves keys an earlier version saved in plain text, and keeps working', () async {
      SharedPreferences.setMockInitialValues({
        'yggdrasil_pref_connection_profiles': jsonEncode([_gateway('a', 'old-secret').toJson(), _gateway('b', 'other-secret').toJson()]),
      });

      final profiles = await ProfileStore.list();
      expect(profiles.map((p) => p.apiKey), ['old-secret', 'other-secret']);
      expect(await _prefsText(), isNot(contains('old-secret')));
      expect(await _prefsText(), isNot(contains('other-secret')));
      expect((await ProfileStore.list()).map((p) => p.apiKey), ['old-secret', 'other-secret']);
    });

    test('upgrading does not announce a change, or screens listening would reload forever', () async {
      SharedPreferences.setMockInitialValues({
        'yggdrasil_pref_connection_profiles': jsonEncode([_gateway('a', 'old-secret').toJson()]),
      });
      final before = ProfileStore.revision.value;
      await ProfileStore.list();
      expect(ProfileStore.revision.value, before);
    });

    test('deleting a connection removes its key from the secret store', () async {
      await ProfileStore.upsert(_gateway('a', 'secret-a'));
      await ProfileStore.upsert(_gateway('b', 'secret-b'));
      await ProfileStore.delete('a');

      expect((await _vault()).values, isNot(contains('secret-a')));
      expect((await _vault()).values, contains('secret-b'));
    });

    test('a changed key replaces the old one', () async {
      await ProfileStore.upsert(_gateway('a', 'old'));
      await ProfileStore.upsert(_gateway('a', 'new'));
      expect((await _vault()).values, ['new']);
    });
  });

  test('the QR link key', () async {
    await HubStore.save(const HubLink('https://gw.example.com', 'hub-secret'));
    expect(await _prefsText(), isNot(contains('hub-secret')));
    expect((await HubStore.saved())?.key, 'hub-secret');

    await HubStore.clear();
    expect(await HubStore.saved(), isNull);
    expect((await _vault()).values, isNot(contains('hub-secret')));
  });

  test('the QR link key saved in plain text by an earlier version is moved', () async {
    SharedPreferences.setMockInitialValues({'yggdrasil_pref_hub_url': 'https://gw.example.com', 'yggdrasil_pref_hub_key': 'hub-secret'});
    expect((await HubStore.saved())?.key, 'hub-secret');
    expect(await _prefsText(), isNot(contains('hub-secret')));
    expect((await HubStore.saved())?.key, 'hub-secret');
  });

  test('the host key', () async {
    await PiSettingsStore.save(PiSettings(baseUrl: 'http://pi:1', apiKey: 'pi-secret'));
    expect(await _prefsText(), isNot(contains('pi-secret')));
    expect((await PiSettingsStore.load()).apiKey, 'pi-secret');

    await PiSettingsStore.clear();
    expect((await _vault()).values, isNot(contains('pi-secret')));
  });

  test('the Local Terminal token', () async {
    await LocalCompanionSettingsStore.save(LocalCompanionSettings(enabled: true, baseUrl: 'http://127.0.0.1:8765', token: 'tok-secret'));
    expect(await _prefsText(), isNot(contains('tok-secret')));
    expect((await LocalCompanionSettingsStore.load()).token, 'tok-secret');
  });

  test('the voice token', () async {
    await TtsSettingsStore.save(const TtsSettings(engine: TtsEngine.replicate, replicateToken: 'r8_secret'));
    expect(await _prefsText(), isNot(contains('r8_secret')));
    final loaded = await TtsSettingsStore.load();
    expect(loaded.replicateToken, 'r8_secret');
    expect(loaded.engine, TtsEngine.replicate);
  });

  test('settings saved in plain text by an earlier version are moved on first read, whichever store', () async {
    SharedPreferences.setMockInitialValues({
      'yggdrasil_pref_pi_settings': jsonEncode({'baseUrl': 'http://pi:1', 'apiKey': 'pi-secret'}),
      'yggdrasil_pref_local_companion_settings': jsonEncode({'enabled': true, 'baseUrl': 'http://127.0.0.1:8765', 'token': 'tok-secret'}),
      'yggdrasil_pref_tts_settings': jsonEncode({'engine': 'replicate', 'replicateToken': 'r8_secret'}),
    });

    expect((await PiSettingsStore.load()).apiKey, 'pi-secret');
    expect((await LocalCompanionSettingsStore.load()).token, 'tok-secret');
    expect((await TtsSettingsStore.load()).replicateToken, 'r8_secret');
    final text = await _prefsText();
    for (final secret in ['pi-secret', 'tok-secret', 'r8_secret']) {
      expect(text, isNot(contains(secret)));
    }
  });

  group('when the keystore is broken', () {
    setUp(() {
      FlutterSecureStoragePlatform.instance = _BrokenKeystore();
      SecretStore.dropCache();
    });

    test('a key is kept where it was instead of lost', () async {
      await ProfileStore.upsert(_gateway('a', 'secret-a'));
      expect((await ProfileStore.list()).single.apiKey, 'secret-a');
    });

    test('plain-text keys from an earlier version are left in place', () async {
      SharedPreferences.setMockInitialValues({
        'yggdrasil_pref_connection_profiles': jsonEncode([_gateway('a', 'old-secret').toJson()]),
        'yggdrasil_pref_hub_url': 'https://gw.example.com',
        'yggdrasil_pref_hub_key': 'hub-secret',
      });
      expect((await ProfileStore.list()).single.apiKey, 'old-secret');
      expect((await HubStore.saved())?.key, 'hub-secret');
    });
  });
}
