import 'package:app/gateway/gateway_settings.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import '../support/harness.dart';

Future<void> openSettings(WidgetTester tester) async {
  await openHome(tester);
  await openDrawer(tester);
  // The drawer's gear icon (no visible text).
  await pumpUntil(tester, findButton(s('settings.title')), reason: 'Ajustes en el menú lateral');
  await tapAndPump(tester, findButton(s('settings.title')));
  await pumpUntil(tester, find.text(s('projectsUses.title')), reason: 'pantalla de Ajustes');
}

/// Every TextField's current text on screen.
List<String> fieldTexts(WidgetTester tester) =>
    tester.widgetList<TextField>(find.byType(TextField)).map((f) => f.controller?.text ?? '').toList();

void settingsFlow() {
  group('ajustes', () {
    e2eTest('Ajustes abre y lista sus secciones', (tester) async {
      await openSettings(tester);
      await shot('settings');
      for (final key in ['projectsUses.title', 'settings.language', 'settings.theme']) {
        expect(find.text(s(key)), findsWidgets, reason: 'fila $key en Ajustes');
      }
      expect(tester.takeException(), isNull);
    });

    e2eTest('Ajustes > Proyectos usa… muestra la conexión elegida', (tester) async {
      await openSettings(tester);
      await tapAndPump(tester, find.text(s('projectsUses.title')));
      await pumpUntil(tester, find.text(s('projectsUses.manage')), reason: 'pantalla Ajustes > Proyectos usa…');
      await shot('settings-projects-uses');
      expect(find.text('QA gateway'), findsOneWidget);
      expect((await GatewaySettingsStore.load()).baseUrl, E2E.gatewayUrl);
    });

    e2eTest('Ajustes > Proyectos usa… puede apagar Proyectos', (tester) async {
      await openSettings(tester);
      await tapAndPump(tester, find.text(s('projectsUses.title')));
      await pumpUntil(tester, find.text(s('projectsUses.none')));
      await tapAndPump(tester, find.text(s('projectsUses.none')));
      await pumpFor(tester, const Duration(seconds: 1));
      expect((await GatewaySettingsStore.load()).isReady, isFalse);
    });
  });
}
