import 'package:app/update/app_update.dart';
import 'package:flutter_test/flutter_test.dart';

Map<String, Object?> release(String tag, {bool draft = false, bool prerelease = false}) => {
  'tag_name': tag,
  'html_url': 'https://github.com/x/y/releases/tag/$tag',
  'draft': draft,
  'prerelease': prerelease,
};

void main() {
  group('AppVersion', () {
    test('parses major.minor.patch, with or without a v', () {
      expect(AppVersion.tryParse('1.0.1').toString(), '1.0.1');
      expect(AppVersion.tryParse('v2.10.3').toString(), '2.10.3');
    });

    test('anything else is not a version we offer', () {
      for (final bad in ['1.0', '1.0.1-beta', '1.0.1+2', 'latest', '', null, '1.a.0']) {
        expect(AppVersion.tryParse(bad), isNull, reason: '$bad');
      }
    });

    test('compares number by number, not as text', () {
      expect(AppVersion.tryParse('1.0.10')! > AppVersion.tryParse('1.0.9')!, isTrue);
      expect(AppVersion.tryParse('1.10.0')! > AppVersion.tryParse('1.9.9')!, isTrue);
      expect(AppVersion.tryParse('2.0.0')! > AppVersion.tryParse('1.99.99')!, isTrue);
      expect(AppVersion.tryParse('1.0.1')! > AppVersion.tryParse('1.0.1')!, isFalse);
      expect(AppVersion.tryParse('1.0.1'), AppVersion.tryParse('v1.0.1'));
    });
  });

  group('latestAndroidRelease', () {
    test('picks the highest Android release, whatever the order', () {
      final latest = latestAndroidRelease([
        release('app-android-v1.0.0'),
        release('app-android-v1.0.10'),
        release('app-android-v1.0.9'),
      ]);
      expect(latest!.version.toString(), '1.0.10');
      expect(latest.releaseUrl, endsWith('app-android-v1.0.10'));
    });

    test('ignores the desktop releases, drafts, pre-releases and tags that are not versions', () {
      final latest = latestAndroidRelease([
        release('app-desktop-v9.9.9'),
        release('app-android-v3.0.0', draft: true),
        release('app-android-v2.0.0', prerelease: true),
        release('app-android-vnext'),
        release('app-android-v1.0.1'),
      ]);
      expect(latest!.version.toString(), '1.0.1');
    });

    test('null when there is nothing to offer', () {
      expect(latestAndroidRelease([release('app-desktop-v0.1.26')]), isNull);
      expect(latestAndroidRelease(const []), isNull);
      expect(latestAndroidRelease({'message': 'rate limited'}), isNull);
      expect(latestAndroidRelease(null), isNull);
      expect(
        latestAndroidRelease([
          {'tag_name': 'app-android-v1.0.0'}, // no page to open
          'nonsense',
        ]),
        isNull,
      );
    });
  });
}
