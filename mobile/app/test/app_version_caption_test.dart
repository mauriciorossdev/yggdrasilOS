import 'package:app/chat/app_version_caption.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:package_info_plus/package_info_plus.dart';

void main() {
  testWidgets('shows the installed version and nothing else', (tester) async {
    PackageInfo.setMockInitialValues(
      appName: 'Yggdrasil',
      packageName: 'com.example',
      version: '1.0.2',
      buildNumber: '3',
      buildSignature: '',
    );
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: AppVersionCaption())));
    await tester.pumpAndSettle();
    expect(find.text('v1.0.2'), findsOneWidget);
    expect(find.textContaining('ROOTED'), findsNothing);
  });
}
