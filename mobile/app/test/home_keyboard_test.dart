import 'package:app/chat/chat_list_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'fake_client.dart';

void main() {
  setUp(() => SharedPreferences.setMockInitialValues({}));

  testWidgets('the chats home fits above an open keyboard', (tester) async {
    // A 360x780 phone with the keyboard taking 360.
    tester.view.physicalSize = const Size(360, 780);
    tester.view.devicePixelRatio = 1;
    tester.view.viewInsets = const FakeViewPadding(bottom: 360);
    addTearDown(tester.view.reset);

    await tester.pumpWidget(MaterialApp(
      home: ChatListScreen(
        client: FakeClient({'sessions.list': (_) => {'sessions': []}}),
        events: const Stream.empty(),
        connected: Future.value(),
        status: '',
        slashCommands: const [],
        onProfileChanged: () async {},
        pendingSessions: <String>{},
        onOpenSession: (_) {},
      ),
    ));
    await tester.pump(const Duration(milliseconds: 500));

    expect(tester.takeException(), isNull);
    // The suggestions stay visible, right above the composer.
    expect(find.text('¿Qué puedes hacer?').hitTestable(), findsOneWidget);
  });
}
