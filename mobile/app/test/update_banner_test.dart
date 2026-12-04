import 'package:app/l10n/app_strings.dart';
import 'package:app/update/app_update.dart';
import 'package:app/update/update_banner.dart';
import 'package:app/update/update_checker.dart';
import 'package:app/update/update_tile.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

UpdateChecker fake({String installed = '1.0.1', List<String> tags = const ['app-android-v1.0.2']}) => UpdateChecker(
  currentVersion: () async => AppVersion.tryParse(installed),
  get: (url, headers) async => http.Response(
    '[${tags.map((t) => '{"tag_name":"$t","html_url":"https://github.com/x/y/releases/tag/$t","draft":false,"prerelease":false}').join(',')}]',
    200,
  ),
  now: DateTime.now,
  playBuild: () => false,
);

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
    UpdateChecker.autoStart = true;
    AppStrings.current = 'es';
    addTearDown(() => UpdateChecker.autoStart = false);
  });

  testWidgets('shows the new version, opens its page and can be dismissed', (tester) async {
    final opened = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: UpdateBanner(checker: fake(), open: (url) async => opened.add(url)),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('1.0.2'), findsOneWidget);

    await tester.tap(find.text(AppStrings.t('update.view')));
    expect(opened, ['https://github.com/x/y/releases/tag/app-android-v1.0.2']);

    await tester.tap(find.text(AppStrings.t('update.later')));
    await tester.pumpAndSettle();
    expect(find.textContaining('1.0.2'), findsNothing);
  });

  testWidgets('shows nothing when already up to date', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: UpdateBanner(checker: fake(installed: '1.0.2')),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text(AppStrings.t('update.view')), findsNothing);
  });

  testWidgets('the switch turns the notice off and back on', (tester) async {
    final checker = fake();
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Column(
            children: [
              UpdateBanner(checker: checker, open: (_) async {}),
              UpdateTile(checker: checker),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text(AppStrings.t('update.view')), findsOneWidget);

    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    expect(find.text(AppStrings.t('update.view')), findsNothing);
    expect(tester.widget<Switch>(find.byType(Switch)).value, isFalse);

    await tester.tap(find.byType(Switch));
    await tester.pumpAndSettle();
    expect(find.text(AppStrings.t('update.view')), findsOneWidget);
  });
}
