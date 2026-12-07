import 'dart:convert';
import 'dart:io';

import 'package:app/chat/projects_screen.dart';
import 'package:app/chat/settings_screen.dart';
import 'package:app/gateway/gateway_settings.dart';
import 'package:app/hub/hub_link.dart';
import 'package:app/l10n/app_strings.dart';
import 'package:app/profiles/connection_profile.dart';
import 'package:app/profiles/profile_store.dart';
import 'package:app/services/assistant_visibility.dart';
import 'package:app/services/yggdrasil_client.dart';
import 'package:app/update/app_update.dart';
import 'package:app/update/update_checker.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AssistantVisibility.shown.value = false;
  });

  testWidgets('the home lists the projects of the saved connection', (
    tester,
  ) async {
    late HttpServer server;
    await tester.runAsync(() async {
      server = await HttpServer.bind('127.0.0.1', 0);
      server.listen((request) async {
        final socket = await WebSocketTransformer.upgrade(request);
        socket.listen((data) {
          final msg = jsonDecode(data as String) as Map;
          final result = msg['method'] == 'projects.list'
              ? {
                  'projects': [
                    {
                      'id': 'p1',
                      'name': 'harness',
                      'path': '/tmp/harness',
                      'lastOpenedAt': 1,
                      'isOpen': true,
                    },
                  ],
                }
              : {'ok': true};
          socket.add(jsonEncode({'id': msg['id'], 'result': result}));
        });
      });
      await ProfileStore.upsert(
        ConnectionProfile(
          id: 'mine',
          name: 'Mac',
          type: ConnectionProfileType.gateway,
          baseUrl: 'http://127.0.0.1:${server.port}',
          apiKey: 'k',
        ),
      );
      await GatewaySettingsStore.use('mine');
    });

    await tester.pumpWidget(
      const MaterialApp(home: ProjectsScreen(home: true)),
    );
    for (var i = 0; i < 50 && find.text('harness').evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
    }

    expect(find.text('harness'), findsOneWidget);
    expect(find.text(AppStrings.t('home.connectFirst')), findsNothing);
    await tester.pumpWidget(const SizedBox()); // drops the connection
    await tester.runAsync(() => server.close(force: true));
    await tester.pump(
      const Duration(seconds: 10),
    ); // the connection's own timers
  });

  Future<void> settle(WidgetTester tester, Finder wanted) async {
    for (var i = 0; i < 100 && wanted.evaluate().isEmpty; i++) {
      await tester.runAsync(
        () => Future<void>.delayed(const Duration(milliseconds: 20)),
      );
      await tester.pump();
    }
  }

  testWidgets('a link that does not answer says so, with a way out', (
    tester,
  ) async {
    await tester.runAsync(
      () =>
          HubStore.save(const HubLink('http://127.0.0.1:1', 'k', local: true)),
    );
    await tester.pumpWidget(
      const MaterialApp(home: ProjectsScreen(home: true)),
    );
    await settle(tester, find.text(AppStrings.t('hub.unreachable')));

    expect(find.text(AppStrings.t('hub.unreachable')), findsOneWidget);
    expect(find.text(AppStrings.t('common.retry')), findsOneWidget);
    expect(find.textContaining('Exception'), findsNothing);
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 10));
  });

  testWidgets(
    'an address typed before Proyectos was ever turned on is used, not asked for again',
    (tester) async {
      await tester.runAsync(
        () => ProfileStore.upsert(
          ConnectionProfile(
            id: 'typed',
            name: 'Mac',
            type: ConnectionProfileType.gateway,
            baseUrl: 'http://127.0.0.1:1',
            apiKey: 'k',
          ),
        ),
      );
      await tester.pumpWidget(
        const MaterialApp(home: ProjectsScreen(home: true)),
      );
      for (var i = 0; i < 20; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 20)),
        );
        await tester.pump();
      }

      expect(find.text(AppStrings.t('home.connectFirst')), findsNothing);
      final settings = await tester.runAsync(GatewaySettingsStore.load);
      expect(settings!.isReady, isTrue);
      await tester.pumpWidget(const SizedBox());
      await tester.pump(const Duration(seconds: 10));
    },
  );

  testWidgets(
    'settings keeps the assistant, Host and phone projects off the screen',
    (tester) async {
      tester.view.physicalSize = const Size(1200, 4000);
      addTearDown(tester.view.reset);
      await tester.pumpWidget(
        MaterialApp(
          home: SettingsScreen(
            client: YggdrasilClient(baseUrl: 'http://127.0.0.1:1', apiKey: ''),
            onProfileChanged: () async {},
          ),
        ),
      );
      await tester.pump();

      expect(find.text(AppStrings.t('settings.showAssistant')), findsOneWidget);
      expect(find.text(AppStrings.t('settings.language')), findsOneWidget);
      expect(find.text(AppStrings.t('update.toggleTitle')), findsOneWidget);
      for (final key in [
        'settings.personalityTitle',
        'voice.settings.title',
        'settings.capabilitiesRow',
        'settings.host',
        'settings.localCompanion',
      ]) {
        expect(find.text(AppStrings.t(key)), findsNothing, reason: key);
      }
    },
  );

  testWidgets(
    'a project open on the computer is listed once, and the search covers it',
    (tester) async {
      late HttpServer server;
      await tester.runAsync(() async {
        server = await HttpServer.bind('127.0.0.1', 0);
        server.listen((request) async {
          final socket = await WebSocketTransformer.upgrade(request);
          socket.listen((data) {
            final msg = jsonDecode(data as String) as Map;
            final result = switch (msg['method']) {
              'projects.list' => {
                'projects': [
                  {
                    'id': 'p1',
                    'name': 'harness',
                    'path': '/tmp/harness',
                    'lastOpenedAt': 2,
                    'isOpen': true,
                  },
                  {
                    'id': 'p2',
                    'name': 'older',
                    'path': '/tmp/older',
                    'lastOpenedAt': 1,
                    'isOpen': false,
                  },
                ],
              },
              'desktops.list' => {
                'desktops': [
                  {
                    'desktopId': 'd1',
                    'name': 'Mac',
                    'online': true,
                    'projects': [
                      {'id': 'p1', 'name': 'harness', 'port': 5000},
                    ],
                  },
                ],
              },
              _ => {'ok': true},
            };
            socket.add(jsonEncode({'id': msg['id'], 'result': result}));
          });
        });
        final url = 'http://127.0.0.1:${server.port}';
        await HubStore.save(HubLink(url, 'k', local: true));
        await ProfileStore.upsert(
          ConnectionProfile(
            id: 'mine',
            name: 'Mac',
            type: ConnectionProfileType.gateway,
            baseUrl: url,
            apiKey: 'k',
          ),
        );
        await GatewaySettingsStore.use('mine');
      });

      await tester.pumpWidget(
        const MaterialApp(home: ProjectsScreen(home: true)),
      );
      for (var i = 0; i < 100 && find.text('older').evaluate().isEmpty; i++) {
        await tester.runAsync(
          () => Future<void>.delayed(const Duration(milliseconds: 20)),
        );
        await tester.pump();
      }

      expect(find.text('harness'), findsOneWidget);
      expect(find.text('older'), findsOneWidget);
      await tester.enterText(find.byType(TextField), 'old');
      await tester.pump();
      expect(find.text('harness'), findsNothing);
      expect(find.text('older'), findsOneWidget);
      expect(find.text(AppStrings.t('projects.noMatches')), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.runAsync(() => server.close(force: true));
      await tester.pump(const Duration(seconds: 10));
    },
  );

  testWidgets('a new version is announced even with nothing to list', (
    tester,
  ) async {
    UpdateChecker.instance.available.value = UpdateInfo(
      AppVersion.tryParse('9.0.0')!,
      'https://example.com',
    );
    addTearDown(() => UpdateChecker.instance.available.value = null);
    await tester.pumpWidget(
      const MaterialApp(home: ProjectsScreen(home: true)),
    );
    await tester.pump();

    expect(find.text(AppStrings.t('home.connectFirst')), findsOneWidget);
    expect(
      find.text(AppStrings.tp('update.available', {'version': '9.0.0'})),
      findsOneWidget,
    );
  });

  testWidgets(
    'a project opened from the link asks about its real folder, not a label',
    (tester) async {
      late HttpServer server;
      final asked = <String>[];
      await tester.runAsync(() async {
        server = await HttpServer.bind('127.0.0.1', 0);
        server.listen((request) async {
          final socket = await WebSocketTransformer.upgrade(request);
          socket.listen((data) {
            final msg = jsonDecode(data as String) as Map;
            final path = (msg['params'] as Map?)?['projectPath'];
            if (path != null) asked.add(path as String);
            final result = switch (msg['method']) {
              'desktops.list' => {
                'desktops': [
                  {
                    'desktopId': 'd1',
                    'name': 'Mac',
                    'online': true,
                    'endpoints': {'lan': '127.0.0.1'},
                    'gatewayKey': 'k',
                    'projects': [
                      {'id': 'p1', 'name': 'harness', 'port': server.port},
                    ],
                  },
                ],
              },
              'workspace.info' => {'workspaceRoot': '/Users/me/harness'},
              _ => {'ok': true},
            };
            socket.add(jsonEncode({'id': msg['id'], 'result': result}));
          });
        });
        await HubStore.save(
          HubLink('http://127.0.0.1:${server.port}', 'k', local: true),
        );
      });

      await tester.pumpWidget(
        const MaterialApp(home: ProjectsScreen(home: true)),
      );
      Future<void> until(bool Function() done) async {
        for (var i = 0; i < 150 && !done(); i++) {
          await tester.runAsync(
            () => Future<void>.delayed(const Duration(milliseconds: 20)),
          );
          await tester.pump(const Duration(milliseconds: 20));
        }
      }

      await until(() => find.text('harness').evaluate().isNotEmpty);
      await tester.tap(find.text('harness'));
      await until(() => asked.isNotEmpty);

      expect(asked, isNotEmpty);
      expect(asked.toSet(), {'/Users/me/harness'});
      await tester.pumpWidget(const SizedBox());
      await tester.runAsync(() => server.close(force: true));
      await tester.pump(const Duration(seconds: 30));
    },
  );
}
