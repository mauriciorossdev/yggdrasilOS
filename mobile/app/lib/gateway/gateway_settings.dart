import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';

import '../profiles/connection_profile.dart';
import '../profiles/profile_store.dart';

/// Which saved connection "manage the computer" features (Proyectos and
/// whatever follows it) talk to. It only points at a connection by id: the
/// address and key live in one place, the connection itself, so editing or
/// deleting it needs no second copy kept in step.
///
/// Deliberately independent of the connection the chat uses: a `direct`
/// chat profile has no gateway at all, and these features must keep working
/// whichever one is active for chat.
class GatewaySettings {
  final bool enabled;
  final String? connectionId;

  /// The connection [connectionId] points at; null when nothing is chosen or it was deleted.
  final ConnectionProfile? connection;

  const GatewaySettings({required this.enabled, this.connectionId, this.connection});

  String get baseUrl => connection?.baseUrl ?? '';
  String? get apiKey => connection?.apiKey;

  bool get isReady => enabled && baseUrl.isNotEmpty;
}

class GatewaySettingsStore {
  // Same convention ProfileStore uses (its own comment notes this constant
  // is duplicated verbatim across files since it's a literal, not a moving
  // target).
  static const _prefPrefix = 'yggdrasil_pref_';
  static const _key = '${_prefPrefix}gateway_settings';

  /// Readers can overlap (the chat list and a deep link at startup): they share
  /// the read in progress, so the upgrade from the old format runs once instead
  /// of saving the same address twice.
  static Future<({bool enabled, String? connectionId})?>? _reading;

  /// What's stored, resolved against the saved connections. Null: nothing saved.
  static Future<GatewaySettings?> saved() async {
    final stored = await _read();
    if (stored == null) return null;
    return _resolve(stored.enabled, stored.connectionId);
  }

  static Future<void> clear() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_key);
  }

  static Future<GatewaySettings> load() async {
    final stored = await _read();
    if (stored != null) return _resolve(stored.enabled, stored.connectionId);

    final seeded = await _seedFromGatewayProfile();
    // Nothing to point at yet: not saved, since on a fresh install this runs
    // before any connection exists and saving it would block every later seed.
    if (seeded != null) await _write(false, seeded.id);
    return _resolve(false, seeded?.id);
  }

  /// Proyectos talks to [connectionId] from now on. Choosing it is the opt-in.
  static Future<void> use(String connectionId) => _write(true, connectionId);

  /// Turns Proyectos off but remembers which connection it used.
  static Future<void> turnOff() async {
    final stored = await _read();
    await _write(false, stored?.connectionId);
  }

  // ---- storage ----

  static Future<({bool enabled, String? connectionId})?> _read() {
    final running = _reading;
    if (running != null) return running;
    final run = _readAndUpgrade();
    _reading = run;
    run.then<void>((_) => _reading = null, onError: (_) => _reading = null);
    return run;
  }

  static Future<({bool enabled, String? connectionId})?> _readAndUpgrade() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_key);
    if (raw == null || raw.isEmpty) return null;
    Map<String, dynamic> json;
    try {
      json = jsonDecode(raw) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
    final enabled = json['enabled'] == true;
    final id = json['connectionId']?.toString();
    if (id != null || !json.containsKey('baseUrl')) return (enabled: enabled, connectionId: id);

    // Before connections were shared this held its own copy of the address and key.
    final connection = await _connectionFor(json['baseUrl']?.toString() ?? '', json['apiKey']?.toString());
    await _write(enabled, connection?.id);
    return (enabled: enabled, connectionId: connection?.id);
  }

  /// The saved connection for an old copy of an address and key, or a new one
  /// (not activated for the chat) when none matches, so the key isn't lost.
  static Future<ConnectionProfile?> _connectionFor(String baseUrl, String? apiKey) async {
    if (baseUrl.trim().isEmpty) return null;
    final gateways = (await ProfileStore.list()).where((p) => p.type == ConnectionProfileType.gateway && sameAddress(p.baseUrl, baseUrl));
    for (final p in gateways) {
      if ((p.apiKey ?? '') == (apiKey ?? '')) return p;
    }
    final host = Uri.tryParse(baseUrl)?.host ?? '';
    final profile = ConnectionProfile(
      id: 'proj-${DateTime.now().millisecondsSinceEpoch}',
      name: host.isEmpty ? baseUrl : host,
      type: ConnectionProfileType.gateway,
      baseUrl: baseUrl,
      apiKey: apiKey ?? '',
    );
    await ProfileStore.upsert(profile);
    return profile;
  }

  static Future<void> _write(bool enabled, String? connectionId) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_key, jsonEncode({'enabled': enabled, if (connectionId != null) 'connectionId': connectionId}));
  }

  static Future<GatewaySettings> _resolve(bool enabled, String? id) async {
    if (id == null) return GatewaySettings(enabled: enabled);
    for (final p in await ProfileStore.list()) {
      if (p.id == id && p.type == ConnectionProfileType.gateway) return GatewaySettings(enabled: enabled, connectionId: id, connection: p);
    }
    return GatewaySettings(enabled: enabled, connectionId: id);
  }

  // Convenience for users who already have a `gateway`-type ConnectionProfile
  // from before this setting existed — pre-selects it instead of asking them
  // to choose, but leaves Proyectos off: activating a network feature is an
  // explicit opt-in, never inferred from an unrelated setting.
  static Future<ConnectionProfile?> _seedFromGatewayProfile() async {
    final profiles = await ProfileStore.list();
    final matches = profiles.where((p) => p.type == ConnectionProfileType.gateway && (p.baseUrl?.isNotEmpty ?? false));
    if (matches.isEmpty) return null;
    // A computer found through the QR beats the link server itself (the
    // always-on assistant), which has no projects of its own to manage.
    return matches.firstWhere((p) => p.isFromHub, orElse: () => matches.first);
  }
}
