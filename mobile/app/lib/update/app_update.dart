// Which Android release is the newest, from GitHub's list of releases of the public repo. Pure Dart: the
// network and the screen live elsewhere (update_checker.dart, update_banner.dart).

/// A release tag looks like `app-android-v1.0.1`; the desktop's are `app-desktop-v...` and are ignored.
const String androidTagPrefix = 'app-android-v';

/// `major.minor.patch`. Anything else (a pre-release suffix, a missing part) is not a version we offer.
class AppVersion implements Comparable<AppVersion> {
  final int major, minor, patch;
  const AppVersion(this.major, this.minor, this.patch);

  static final _re = RegExp(r'^v?(\d+)\.(\d+)\.(\d+)$');

  static AppVersion? tryParse(String? text) {
    final m = _re.firstMatch((text ?? '').trim());
    if (m == null) return null;
    return AppVersion(int.parse(m[1]!), int.parse(m[2]!), int.parse(m[3]!));
  }

  @override
  int compareTo(AppVersion other) {
    if (major != other.major) return major.compareTo(other.major);
    if (minor != other.minor) return minor.compareTo(other.minor);
    return patch.compareTo(other.patch);
  }

  bool operator >(AppVersion other) => compareTo(other) > 0;

  @override
  bool operator ==(Object other) => other is AppVersion && compareTo(other) == 0;

  @override
  int get hashCode => Object.hash(major, minor, patch);

  @override
  String toString() => '$major.$minor.$patch';
}

class UpdateInfo {
  final AppVersion version;

  /// The release page: the notes and the hashes to verify the download are there.
  final String releaseUrl;
  const UpdateInfo(this.version, this.releaseUrl);
}

/// The highest published Android release in [releases] (GitHub's `GET /releases`), or null. Drafts and
/// pre-releases are skipped, and so is anything that is not an `app-android-v<major.minor.patch>` tag.
UpdateInfo? latestAndroidRelease(Object? releases) {
  if (releases is! List) return null;
  UpdateInfo? best;
  for (final r in releases) {
    if (r is! Map) continue;
    if (r['draft'] == true || r['prerelease'] == true) continue;
    final tag = r['tag_name'];
    final url = r['html_url'];
    if (tag is! String || url is! String || !tag.startsWith(androidTagPrefix)) continue;
    final version = AppVersion.tryParse(tag.substring(androidTagPrefix.length));
    if (version == null) continue;
    if (best == null || version > best.version) best = UpdateInfo(version, url);
  }
  return best;
}
