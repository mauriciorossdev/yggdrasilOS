import 'package:app/projects/terminal_view_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fake_client.dart';

void main() {
  Future<void> open(WidgetTester tester, List<Map<String, dynamic>> messages) async {
    final client = FakeClient({
      'terminals.expand': (_) => {},
      'terminals.restore': (_) => {},
      'terminals.transcript': (_) => {'available': true, 'messages': messages},
      'terminals.read': (_) => {'text': 'Is this a project you trust?'},
    });
    await tester.pumpWidget(
      MaterialApp(
        home: TerminalViewScreen(client: client, paneId: 'p1', title: 't', harnessCommand: 'claude'),
      ),
    );
    await tester.pump(const Duration(milliseconds: 100));
  }

  testWidgets('a Claude terminal with no conversation yet shows its screen', (tester) async {
    await open(tester, const []);
    expect(find.textContaining('Is this a project you trust?'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('with a conversation it shows the chat, not the screen', (tester) async {
    await open(tester, const [
      {'kind': 'text', 'role': 'assistant', 'text': 'hola'},
    ]);
    expect(find.textContaining('Is this a project you trust?'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
