import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';

import '../build_flavor.dart';
import 'app_update.dart';
import 'update_store.dart';

const _releasesUrl = 'https://api.github.com/repos/mauriciorossdev/yggdrasilOS/releases?per_page=30';

/// Tells the user, once, that a newer Android release exists. It never downloads or installs anything: the
/// notice opens the release page. Only in the GitHub build: the Google Play build is updated by Play.
///
/// It asks GitHub at most once a day (and not at all while the switch is off), nothing from the phone is
/// sent besides what any request carries, and a failure is silent.
class UpdateChecker {
  UpdateChecker({
    Future<AppVersion?> Function()? currentVersion,
    Future<http.Response> Function(Uri url, Map<String, String> headers)? get,
    DateTime Function()? now,
    bool Function()? playBuild,
  }) : _currentVersion = currentVersion ?? _installedVersion,
       _get = get ?? ((url, headers) => http.get(url, headers: headers).timeout(const Duration(seconds: 10))),
       _now = now ?? DateTime.now,
       _playBuild = playBuild ?? (() => isPlayBuild);

  static final UpdateChecker instance = UpdateChecker();

  /// Tests turn it off so opening the home screen never goes to the network.
  static bool autoStart = true;

  static const Duration interval = Duration(hours: 24);

  /// After an answer that is not a list of releases (GitHub's rate limit is 60 an hour per IP, and a shared
  /// address or a mobile carrier can use it up), try again in an hour instead of waiting a whole day.
  static const Duration retryAfterError = Duration(hours: 1);

  final Future<AppVersion?> Function() _currentVersion;
  final Future<http.Response> Function(Uri, Map<String, String>) _get;
  final DateTime Function() _now;
  final bool Function() _playBuild;

  /// The release to tell the user about, or null.
  final ValueNotifier<UpdateInfo?> available = ValueNotifier(null);

  static Future<AppVersion?> _installedVersion() async =>
      AppVersion.tryParse((await PackageInfo.fromPlatform()).version);

  /// Call when the app opens: shows what it already knows at once, then asks GitHub if a day has passed.
  Future<void> start() async {
    if (!autoStart || _playBuild()) return;
    if (!await UpdateStore.isEnabled()) {
      available.value = null;
      return;
    }
    await _showKnown();
    await _askIfDue();
  }

  /// The switch changed. Off clears the notice; on asks right away.
  Future<void> setEnabled(bool enabled) async {
    await UpdateStore.setEnabled(enabled);
    if (!enabled) {
      available.value = null;
      return;
    }
    if (_playBuild()) return;
    await _showKnown();
    await _ask();
  }

  /// "Not now": this version is not shown again; a newer one is.
  Future<void> dismiss() async {
    final info = available.value;
    if (info == null) return;
    await UpdateStore.setDismissed(info.version.toString());
    available.value = null;
  }

  Future<void> _showKnown() async {
    final known = await UpdateStore.latest();
    if (known == null) return;
    await _offer(AppVersion.tryParse(known.$1), known.$2);
  }

  Future<void> _offer(AppVersion? latest, String url) async {
    final current = await _currentVersion();
    if (latest == null || current == null || !(latest > current)) {
      available.value = null;
      return;
    }
    if (await UpdateStore.dismissed() == latest.toString()) {
      available.value = null;
      return;
    }
    available.value = UpdateInfo(latest, url);
  }

  Future<void> _askIfDue() async {
    final last = await UpdateStore.lastCheck();
    if (last != null && _now().difference(last) < interval) return;
    await _ask();
  }

  Future<void> _ask() async {
    final http.Response res;
    try {
      res = await _get(Uri.parse(_releasesUrl), const {
        'accept': 'application/vnd.github+json',
        'user-agent': 'yggdrasil-android',
      });
    } catch (_) {
      return; // offline or timed out: try again next time the app opens
    }
    if (res.statusCode != 200) {
      // Counted as if the last check were far enough back that only [retryAfterError] is left to wait.
      await UpdateStore.setLastCheck(_now().subtract(interval - retryAfterError));
      return;
    }
    await UpdateStore.setLastCheck(_now());
    Object? body;
    try {
      body = jsonDecode(res.body);
    } catch (_) {
      return;
    }
    final latest = latestAndroidRelease(body);
    if (latest == null) return;
    await UpdateStore.setLatest(latest.version.toString(), latest.releaseUrl);
    await _offer(latest.version, latest.releaseUrl);
  }
}
