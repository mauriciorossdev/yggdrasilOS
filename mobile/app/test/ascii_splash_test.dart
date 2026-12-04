import 'dart:async';

import 'package:app/splash/ascii_tree_shape.dart';
import 'package:app/splash/splash_overlay.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('the tree is the desktop one', () {
    // Reference values from running the desktop's buildShape() and hash() (asciiTree.ts) in node.
    test('same shape as the desktop generator', () {
      final s = buildShape();
      var sumBirth = 0.0, sumX = 0;
      final kinds = <CellKind, int>{};
      for (final c in s.map.values) {
        sumBirth += c.birth;
        sumX += c.x * 7 + c.y;
        kinds[c.kind] = (kinds[c.kind] ?? 0) + 1;
      }
      expect(s.map.length, 10150);
      expect([s.box.x0, s.box.x1, s.box.y0, s.box.y1], [75, 253, 42, 212]);
      expect(s.tips.length, 138);
      expect(kinds, {CellKind.wood: 4185, CellKind.root: 1034, CellKind.leaf: 4931});
      expect(sumX, 13058455);
      expect(sumBirth, closeTo(1187113.349, 0.01));
    });

    test('same per-character noise as the desktop', () {
      expect(hash(3, 5), closeTo(0.09490608680061996, 1e-12));
      expect(hash(40, 77), closeTo(0.11922899005003273, 1e-12));
      expect(hash(81, 93), closeTo(0.7726776483468711, 1e-12));
    });

    test('is generated the same way every time', () {
      expect(buildShape().map.length, buildShape().map.length);
    });
  });

  group('layout for a phone', () {
    final shape = buildShape();
    const w = 390.0, h = 800.0, cw = 4.8, ch = 8.64;
    final layout = layoutTree(shape, w: w, h: h, cw: cw, ch: ch);

    test('the whole tree fits the screen, centered', () {
      expect(layout.glyphs, isNotEmpty);
      for (final g in layout.glyphs) {
        expect(g.x, inInclusiveRange(0, w), reason: 'glyph at ${g.x}');
        expect(g.y, inInclusiveRange(0, h), reason: 'glyph at ${g.y}');
      }
      final left = layout.glyphs.map((g) => g.x).reduce((a, b) => a < b ? a : b);
      final right = layout.glyphs.map((g) => g.x).reduce((a, b) => a > b ? a : b) + cw;
      expect((left + right) / 2, closeTo(w / 2, 30));
      // The width is used, not a thin tree in the middle.
      expect(right - left, greaterThan(w * 0.6));
    });

    test('the ground sits where the name goes below it', () {
      expect(layout.groundY, closeTo(h * 0.6, 0.001));
      // Nothing is drawn under the roots' reach, so the name has room: the lowest glyph is above 0.75 of the height.
      final lowest = layout.glyphs.map((g) => g.y).reduce((a, b) => a > b ? a : b);
      expect(lowest, lessThan(h * 0.75));
    });

    test('glyphs are ordered by birth and the growth ends after the last one', () {
      for (var i = 1; i < layout.glyphs.length; i++) {
        expect(layout.glyphs[i].birth, greaterThanOrEqualTo(layout.glyphs[i - 1].birth));
      }
      expect(layout.done, layout.glyphs.last.birth + decode);
    });

    test('a short screen still fits', () {
      final small = layoutTree(shape, w: 320, h: 480, cw: cw, ch: ch);
      for (final g in small.glyphs) {
        expect(g.y, inInclusiveRange(0, 480));
        expect(g.x, inInclusiveRange(0, 320));
      }
    });
  });

  group('the splash over the app', () {
    setUp(() => ColdStartSplash.shown = false);

    Widget app({bool enabled = true, bool reduce = false}) => MaterialApp(
      home: MediaQuery(
        data: MediaQueryData(disableAnimations: reduce, size: const Size(390, 800)),
        child: ColdStartSplash(
          enabled: enabled,
          child: const Scaffold(body: Center(child: Text('app'))),
        ),
      ),
    );

    testWidgets('shows the name over the app, then lets it through by itself', (tester) async {
      tester.view.physicalSize = const Size(390, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app());
      await tester.pump();
      expect(find.byKey(const Key('splash-wordmark')), findsOneWidget);
      expect(find.text('app'), findsNothing); // the first splash frame is not held back by building the app

      await tester.pump(const Duration(milliseconds: 1000));
      expect(find.text('app'), findsNothing); // still growing: nothing heavy is built while things move

      await tester.pump(const Duration(milliseconds: 500)); // 1.5 s: everything is still, the app gets built
      await tester.pump();
      expect(find.text('app'), findsOneWidget);
      expect(find.byKey(const Key('splash-wordmark')), findsOneWidget); // it only fades once the app has drawn

      await tester.pump(const Duration(milliseconds: 600));
      await tester.pump(const Duration(milliseconds: 600));
      expect(find.byKey(const Key('splash-wordmark')), findsNothing);
      expect(find.text('app'), findsOneWidget);
    });

    testWidgets('the app waits for the saved theme even after the splash asks for it', (tester) async {
      tester.view.physicalSize = const Size(390, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      final theme = Completer<void>();
      await tester.pumpWidget(
        MaterialApp(
          home: MediaQuery(
            data: const MediaQueryData(size: Size(390, 800)),
            child: ColdStartSplash(
              ready: theme.future,
              child: const Scaffold(body: Center(child: Text('app'))),
            ),
          ),
        ),
      );
      await tester.pump(); // the first tick starts the clock
      await tester.pump(const Duration(milliseconds: 1500));
      expect(find.text('app'), findsNothing); // asked at 1.4 s, but the theme is not in yet

      theme.complete();
      await tester.pump();
      await tester.pump();
      expect(find.text('app'), findsOneWidget);
      await tester.pump(const Duration(seconds: 2));
    });

    testWidgets('a tap skips the growth', (tester) async {
      tester.view.physicalSize = const Size(390, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app());
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.byKey(const Key('splash-wordmark')), findsOneWidget);

      await tester.tap(find.byType(ColdStartSplash));
      await tester.pump(); // the end of the hold: the app is built
      await tester.pump(); // ... and drawn, so the fade starts
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.byKey(const Key('splash-wordmark')), findsNothing);
      expect(find.text('app'), findsOneWidget);
    });

    testWidgets('plays once per process', (tester) async {
      tester.view.physicalSize = const Size(390, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app());
      await tester.pump(); // the first tick starts the clock
      await tester.pump(const Duration(milliseconds: 1700)); // the end of the hold: the app is built
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 600)); // the fade
      await tester.pump();
      expect(find.byKey(const Key('splash-wordmark')), findsNothing);
      await tester.pumpWidget(const SizedBox());
      await tester.pumpWidget(app());
      await tester.pump();
      expect(find.byKey(const Key('splash-wordmark')), findsNothing);
    });

    testWidgets('can be turned off', (tester) async {
      await tester.pumpWidget(app(enabled: false));
      await tester.pump();
      expect(find.byKey(const Key('splash-wordmark')), findsNothing);
      expect(find.text('app'), findsOneWidget);
    });

    testWidgets('with reduced animations it shows the grown tree briefly and leaves', (tester) async {
      tester.view.physicalSize = const Size(390, 800);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(app(reduce: true));
      await tester.pump();
      expect(find.byKey(const Key('splash-wordmark')), findsOneWidget);
      await tester.pump(const Duration(milliseconds: 800));
      await tester.pump();
      await tester.pump();
      expect(find.byKey(const Key('splash-wordmark')), findsNothing);
      expect(find.text('app'), findsOneWidget);
    });
  });
}
