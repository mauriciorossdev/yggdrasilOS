import 'dart:convert';

import 'package:app/update/app_update.dart';
import 'package:app/update/update_checker.dart';
import 'package:app/update/update_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

String releases(List<String> tags) => jsonEncode([
  for (final t in tags)
    {'tag_name': t, 'html_url': 'https://github.com/x/y/releases/tag/$t', 'draft': false, 'prerelease': false},
]);

void main() {
  late DateTime now;
  late List<Uri> asked;
  late http.Response Function() answer;

  UpdateChecker checker({String installed = '1.0.1', bool play = false}) => UpdateChecker(
    currentVersion: () async => AppVersion.tryParse(installed),
    get: (url, headers) async {
      asked.add(url);
      return answer();
    },
    now: () => now,
    playBuild: () => play,
  );

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    UpdateChecker.autoStart = true;
    addTearDown(() => UpdateChecker.autoStart = false);
    now = DateTime(2026, 12, 5, 10);
    asked = [];
    answer = () => http.Response(releases(['app-android-v1.0.2', 'app-android-v1.0.1', 'app-desktop-v0.1.26']), 200);
  });

  test('offers a newer release', () async {
    final c = checker();
    await c.start();
    expect(c.available.value?.version.toString(), '1.0.2');
    expect(c.available.value?.releaseUrl, endsWith('app-android-v1.0.2'));
    expect(asked, hasLength(1));
  });

  test('says nothing when the installed version is the latest or newer', () async {
    final same = checker(installed: '1.0.2');
    await same.start();
    expect(same.available.value, isNull);
    final ahead = checker(installed: '1.1.0');
    await ahead.start();
    expect(ahead.available.value, isNull);
  });

  test('asks at most once a day, and shows what it already knows in between', () async {
    await checker().start();
    expect(asked, hasLength(1));

    now = now.add(const Duration(hours: 5));
    final again = checker();
    await again.start();
    expect(asked, hasLength(1)); // not yet
    expect(again.available.value?.version.toString(), '1.0.2'); // from what it remembered

    now = now.add(const Duration(hours: 20));
    await checker().start();
    expect(asked, hasLength(2));
  });

  test('with the switch off it neither asks nor shows', () async {
    await UpdateStore.setEnabled(false);
    final c = checker();
    await c.start();
    expect(asked, isEmpty);
    expect(c.available.value, isNull);
  });

  test('turning it off clears the notice and turning it on asks again', () async {
    final c = checker();
    await c.start();
    expect(c.available.value, isNotNull);

    await c.setEnabled(false);
    expect(c.available.value, isNull);
    expect(await UpdateStore.isEnabled(), isFalse);

    await c.setEnabled(true);
    expect(c.available.value?.version.toString(), '1.0.2');
    expect(asked, hasLength(2));
  });

  test('"not now" hides that version, but a newer one shows', () async {
    final c = checker();
    await c.start();
    await c.dismiss();
    expect(c.available.value, isNull);

    now = now.add(const Duration(days: 2));
    final next = checker();
    await next.start();
    expect(next.available.value, isNull); // same version, still waved off

    answer = () => http.Response(releases(['app-android-v1.0.3']), 200);
    now = now.add(const Duration(days: 2));
    final newer = checker();
    await newer.start();
    expect(newer.available.value?.version.toString(), '1.0.3');
  });

  test('a network failure is silent and is tried again the next time the app opens', () async {
    final failing = UpdateChecker(
      currentVersion: () async => AppVersion.tryParse('1.0.1'),
      get: (url, headers) async => throw Exception('offline'),
      now: () => now,
      playBuild: () => false,
    );
    await failing.start();
    expect(failing.available.value, isNull);
    expect(await UpdateStore.lastCheck(), isNull);

    final ok = checker();
    await ok.start();
    expect(ok.available.value, isNotNull);
  });

  test('a rate limit is silent and is asked again in an hour, not a day', () async {
    answer = () => http.Response('{"message":"rate limit"}', 403);
    final c = checker();
    await c.start();
    expect(c.available.value, isNull);
    expect(asked, hasLength(1));

    now = now.add(const Duration(minutes: 59));
    await checker().start();
    expect(asked, hasLength(1)); // not yet

    answer = () => http.Response(releases(['app-android-v1.0.2']), 200);
    now = now.add(const Duration(minutes: 2)); // an hour and a minute after the failed one
    final later = checker();
    await later.start();
    expect(asked, hasLength(2));
    expect(later.available.value?.version.toString(), '1.0.2');
  });

  test('any answer that is not a list of releases is asked again in an hour', () async {
    for (final status in [429, 500, 404]) {
      SharedPreferences.setMockInitialValues({});
      asked.clear();
      answer = () => http.Response('', status);
      await checker().start();
      now = now.add(const Duration(hours: 2));
      await checker().start();
      expect(asked, hasLength(2), reason: 'status $status');
    }
  });

  test('after a good answer it still waits a whole day', () async {
    await checker().start();
    now = now.add(const Duration(hours: 2));
    await checker().start();
    expect(asked, hasLength(1));
  });

  test('a body that is not JSON does not break it', () async {
    answer = () => http.Response('<html>', 200);
    final c = checker();
    await c.start();
    expect(c.available.value, isNull);
  });

  test('the Google Play build never asks: Play updates it', () async {
    final c = checker(play: true);
    await c.start();
    await c.setEnabled(true);
    expect(asked, isEmpty);
    expect(c.available.value, isNull);
  });

  test('tests can keep the home screen off the network', () async {
    UpdateChecker.autoStart = false;
    final c = checker();
    await c.start();
    expect(asked, isEmpty);
  });

  test('what it sends is only a plain request for the public list of releases', () async {
    Map<String, String>? sent;
    final c = UpdateChecker(
      currentVersion: () async => AppVersion.tryParse('1.0.1'),
      get: (url, headers) async {
        sent = headers;
        asked.add(url);
        return http.Response('[]', 200);
      },
      now: () => now,
      playBuild: () => false,
    );
    await c.start();
    expect(asked.single.host, 'api.github.com');
    expect(asked.single.path, '/repos/mauriciorossdev/yggdrasilOS/releases');
    expect(sent!.keys.toSet(), {'accept', 'user-agent'});
  });
}
