import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Where the phone keeps keys and tokens: Android's Keystore through
/// flutter_secure_storage, not SharedPreferences, whose file is plain text that
/// anything with a backup or root access can read.
///
/// Reads are cached for the life of the isolate. The bubble runs in its own
/// isolate and calls [dropCache] before it reads, as it does for preferences.
class SecretStore {
  static const _storage = FlutterSecureStorage();
  static const _prefix = 'ygg.';
  static final Map<String, String?> _cache = {};

  static Future<String?> read(String name) async {
    if (_cache.containsKey(name)) return _cache[name];
    try {
      final value = await _storage.read(key: '$_prefix$name');
      _cache[name] = value;
      return value;
    } catch (e) {
      // Not cached: it may work next time. The caller sees "no secret".
      debugPrint('SecretStore.read($name) failed: ${e.runtimeType}');
      return null;
    }
  }

  /// False when the secret could not be stored securely; the caller then keeps
  /// it where it was rather than lose it.
  static Future<bool> write(String name, String value) async {
    try {
      await _storage.write(key: '$_prefix$name', value: value);
      _cache[name] = value;
      return true;
    } catch (e) {
      debugPrint('SecretStore.write($name) failed: ${e.runtimeType}');
      return false;
    }
  }

  static Future<void> delete(String name) async {
    try {
      await _storage.delete(key: '$_prefix$name');
      _cache[name] = null;
    } catch (e) {
      debugPrint('SecretStore.delete($name) failed: ${e.runtimeType}');
    }
  }

  /// Forget what was read, so the next read asks the keystore again.
  static void dropCache() => _cache.clear();
}

/// A JSON object saved in preferences whose secret [fields] live in [SecretStore]
/// instead. Objects saved before this existed still carry them in plain text:
/// [open] reports that so the caller saves them again through [seal].
class SecretFields {
  static Future<({Map<String, dynamic> json, bool legacy})> open(
    Map<String, dynamic> json,
    String Function(String field) name,
    List<String> fields,
  ) async {
    final out = Map<String, dynamic>.of(json);
    var legacy = false;
    for (final field in fields) {
      final plain = json[field];
      if (plain is String && plain.isNotEmpty) {
        legacy = true;
        continue;
      }
      final secret = await SecretStore.read(name(field));
      if (secret != null && secret.isNotEmpty) out[field] = secret;
    }
    return (json: out, legacy: legacy);
  }

  /// [json] ready to put in preferences: its secrets moved to the store. One
  /// that couldn't be stored stays in the object, so nothing is lost.
  static Future<Map<String, dynamic>> seal(
    Map<String, dynamic> json,
    String Function(String field) name,
    List<String> fields,
  ) async {
    final out = Map<String, dynamic>.of(json);
    for (final field in fields) {
      final value = json[field];
      if (value is String && value.isNotEmpty) {
        if (await SecretStore.write(name(field), value)) out.remove(field);
      } else {
        await SecretStore.delete(name(field));
        out.remove(field);
      }
    }
    return out;
  }
}
