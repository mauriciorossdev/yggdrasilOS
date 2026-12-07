import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../profiles/connection_profile.dart';
import '../profiles/profile_store.dart';
import '../services/secret_store.dart';
import '../services/yggdrasil_client.dart';

/// This phone's own key for one desktop (gateway device-pairing.ts). The shared key stays as a
/// fallback, so a desktop or link server that doesn't know device keys never locks the phone out.
class DeviceKeys {
  static String _name(String desktopId) => 'devkey_$desktopId';

  /// Ids (not secrets) of the desktops this phone has a key for, to find a key's owner.
  static const _desktops = 'yggdrasil_device_key_desktops';

  /// A message for the user: the l10n key of what happened to the phone's own key.
  static final ValueNotifier<String?> notice = ValueNotifier<String?>(null);

  /// [key] was refused. If it is a device key, returns the shared key to carry on with and moves the
  /// profiles back to it. A [revoked] key is deleted; one merely refused is kept, since a desktop
  /// that was downgraded refuses it too.
  static Future<String?> fallback(String key, {required bool revoked}) async {
    if (key.isEmpty) return null;
    final prefs = await SharedPreferences.getInstance();
    for (final id in prefs.getStringList(_desktops) ?? const <String>[]) {
      if (await read(id) != key) continue;
      final shared = await SecretStore.read(_sharedName(id));
      if (shared == null || shared.isEmpty) return null;
      for (final p in await ProfileStore.list()) {
        if (p.hubDesktopId != id || p.apiKey != key) continue;
        p.apiKey = shared;
        await ProfileStore.upsert(p);
      }
      if (revoked) await forget(id);
      notice.value = revoked ? 'pair.revoked' : 'pair.refused';
      return shared;
    }
    return null;
  }

  static Future<String?> read(String desktopId) async {
    if (desktopId.isEmpty) return null;
    final key = await SecretStore.read(_name(desktopId));
    return key == null || key.isEmpty ? null : key;
  }

  static String _sharedName(String desktopId) => 'devshared_$desktopId';

  /// Remembers which shared key this desktop publishes: a local link is recognised by it.
  static Future<void> noteShared(String desktopId, String shared) async {
    if (desktopId.isNotEmpty && shared.isNotEmpty) await SecretStore.write(_sharedName(desktopId), shared);
  }

  /// The profile's key, or the desktop's shared key when the profile uses this phone's own.
  static Future<String?> sharedKeyOf(ConnectionProfile p) async {
    final id = p.hubDesktopId ?? '';
    final own = await read(id);
    if (own == null || p.apiKey != own) return p.apiKey;
    return await SecretStore.read(_sharedName(id)) ?? p.apiKey;
  }

  static Future<void> forget(String desktopId) async {
    await SecretStore.delete(_name(desktopId));
    await SecretStore.delete(_sharedName(desktopId));
  }

  /// Stores the key and moves this desktop's saved profiles to it.
  static Future<bool> save(String desktopId, String key) async {
    final mine = (await ProfileStore.list()).where((p) => p.hubDesktopId == desktopId).toList();
    // Before overwriting: profiles saved by earlier versions never noted the shared key.
    for (final p in mine) {
      await noteShared(desktopId, await sharedKeyOf(p) ?? '');
    }
    if (!await SecretStore.write(_name(desktopId), key)) return false;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setStringList(_desktops, {...?prefs.getStringList(_desktops), desktopId}.toList());
    for (final ConnectionProfile p in mine) {
      p.apiKey = key;
      await ProfileStore.upsert(p);
    }
    return true;
  }
}

/// Asks the desktop behind [client] for a key. [onCode] gets the code to compare on its screen.
/// True once the key is stored; false if it was rejected or nobody answered.
Future<bool> pairWithDesktop(YggdrasilClient client, String phoneName, void Function(String code) onCode) async {
  final asked = await client.call('devices.pair.request', {'name': phoneName}) as Map;
  onCode(asked['code'].toString());
  final res = await client.call(
    'devices.pair.wait',
    {'requestId': asked['requestId']},
    timeout: const Duration(minutes: 3),
  ) as Map;
  if (res['approved'] != true) return false;
  final key = res['key']?.toString() ?? '';
  final desktopId = res['desktopId']?.toString() ?? '';
  if (key.isEmpty || desktopId.isEmpty) return false;
  // The key in use now is the shared one: without noting it there is nothing to go back to when no
  // saved profile points at this computer.
  await DeviceKeys.noteShared(desktopId, client.apiKey);
  if (!await DeviceKeys.save(desktopId, key)) return false;
  // This connection too, not only the saved ones: the computer may no longer let the shared key in.
  client.useKey(key);
  return true;
}
