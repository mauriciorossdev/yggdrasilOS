import 'package:app/ui/ui.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

/// A phone with a 48px navigation bar, and a screen whose list sets its own
/// padding (so it doesn't reserve the bar by itself).
Future<void> _pump(WidgetTester tester, {double keyboard = 0}) async {
  await tester.pumpWidget(MaterialApp(
    builder: (context, child) => MediaQuery(
      data: MediaQuery.of(context).copyWith(
        padding: EdgeInsets.only(bottom: keyboard > 0 ? 0 : 48),
        viewPadding: const EdgeInsets.only(bottom: 48),
        viewInsets: EdgeInsets.only(bottom: keyboard),
      ),
      child: YggSystemInsets(child: child!),
    ),
    home: const Scaffold(
      body: Column(children: [Expanded(child: SizedBox()), SizedBox(key: Key('last'), height: 20)]),
    ),
  ));
}

void main() {
  double screenBottom(WidgetTester tester) => tester.view.physicalSize.height / tester.view.devicePixelRatio;
  double lastBottom(WidgetTester tester) => tester.getBottomLeft(find.byKey(const Key('last'))).dy;

  testWidgets('the last item stays above the navigation bar', (tester) async {
    await _pump(tester);
    expect(lastBottom(tester), screenBottom(tester) - 48);
  });

  testWidgets('with the keyboard open there is no extra gap', (tester) async {
    await _pump(tester, keyboard: 300);
    expect(lastBottom(tester), screenBottom(tester) - 300);
  });
}
