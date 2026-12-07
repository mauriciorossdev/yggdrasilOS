// Smoke tests of what the app opens on.
//
// Few pumps and no pumpAndSettle(): with the assistant on, initState opens a real WebSocket that has
// no gateway to reach here and would hang the test.

import 'dart:convert';
import 'dart:io';

import 'package:app/l10n/app_strings.dart';
import 'package:app/main.dart';
import 'package:app/services/assistant_visibility.dart';
import 'package:app/services/yggdrasil_client.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    AssistantVisibility.shown.value = false;
  });

  testWidgets('opens on the computers, asking to connect one, with no assistant', (tester) async {
    await tester.pumpWidget(const YggdrasilApp());
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('Yggdrasil'), findsOneWidget);
    expect(find.text(AppStrings.t('home.connectFirst')), findsOneWidget);
    expect(find.text('YGGDRASIL'), findsNothing); // the assistant's home
  });

  testWidgets('opens on the assistant once it is turned on', (tester) async {
    AssistantVisibility.shown.value = true;
    await tester.pumpWidget(const YggdrasilApp());
    await tester.pump();

    expect(find.text('YGGDRASIL'), findsOneWidget);
    expect(find.text(AppStrings.t('home.connectFirst')), findsNothing);
  });

  test('the choice is remembered, and off is the default', () async {
    await AssistantVisibility.load();
    expect(AssistantVisibility.shown.value, isFalse);
    await AssistantVisibility.set(true);
    AssistantVisibility.shown.value = false;
    await AssistantVisibility.load();
    expect(AssistantVisibility.shown.value, isTrue);
  });

  test('no phone tools are offered to a gateway while the assistant is hidden', () async {
    final server = await HttpServer.bind('127.0.0.1', 0);
    final offered = <int>[];
    server.listen((request) async {
      final socket = await WebSocketTransformer.upgrade(request);
      socket.listen((data) {
        final msg = jsonDecode(data as String) as Map;
        if (msg['method'] == 'device.tools.register') offered.add(((msg['params'] as Map)['tools'] as List).length);
        socket.add(jsonEncode({'id': msg['id'], 'result': {'ok': true}}));
      });
    });
    Future<int> connect() async {
      final before = offered.length;
      final client = YggdrasilClient(baseUrl: 'http://127.0.0.1:${server.port}', apiKey: 'k')..connectToMirror((_) {});
      for (var i = 0; i < 100 && offered.length == before; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 20));
      }
      client.disconnect();
      return offered.last;
    }

    expect(await connect(), 0);
    AssistantVisibility.shown.value = true;
    expect(await connect(), greaterThan(0));
    await server.close(force: true);
  });
}
