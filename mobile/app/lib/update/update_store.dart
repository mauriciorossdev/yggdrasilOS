import 'package:shared_preferences/shared_preferences.dart';

/// What the update notice remembers: whether it is on, when it last asked GitHub, the newest version it
/// saw (so the notice shows at once, without waiting for the network) and the version the user waved off.
class UpdateStore {
  static const _enabledKey = 'yggdrasil_pref_update_notice';
  static const _lastCheckKey = 'yggdrasil_update_last_check';
  static const _versionKey = 'yggdrasil_update_latest_version';
  static const _urlKey = 'yggdrasil_update_latest_url';
  static const _dismissedKey = 'yggdrasil_update_dismissed';

  /// On by default: it only tells the user a new version exists.
  static Future<bool> isEnabled() async => (await SharedPreferences.getInstance()).getBool(_enabledKey) ?? true;

  static Future<void> setEnabled(bool enabled) async =>
      (await SharedPreferences.getInstance()).setBool(_enabledKey, enabled);

  static Future<DateTime?> lastCheck() async {
    final ms = (await SharedPreferences.getInstance()).getInt(_lastCheckKey);
    return ms == null ? null : DateTime.fromMillisecondsSinceEpoch(ms);
  }

  static Future<void> setLastCheck(DateTime at) async =>
      (await SharedPreferences.getInstance()).setInt(_lastCheckKey, at.millisecondsSinceEpoch);

  /// The newest release seen, as (version, url), or null.
  static Future<(String, String)?> latest() async {
    final prefs = await SharedPreferences.getInstance();
    final v = prefs.getString(_versionKey), u = prefs.getString(_urlKey);
    return v == null || u == null ? null : (v, u);
  }

  static Future<void> setLatest(String version, String url) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_versionKey, version);
    await prefs.setString(_urlKey, url);
  }

  static Future<String?> dismissed() async => (await SharedPreferences.getInstance()).getString(_dismissedKey);

  static Future<void> setDismissed(String version) async =>
      (await SharedPreferences.getInstance()).setString(_dismissedKey, version);
}
