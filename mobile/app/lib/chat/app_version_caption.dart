import 'package:flutter/material.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../theme/ygg_theme.dart';

/// The installed version of the app (`v1.0.2`), under the composer. Blank if it cannot be read.
class AppVersionCaption extends StatefulWidget {
  const AppVersionCaption({super.key});

  @override
  State<AppVersionCaption> createState() => _AppVersionCaptionState();
}

class _AppVersionCaptionState extends State<AppVersionCaption> {
  String _version = '';

  @override
  void initState() {
    super.initState();
    PackageInfo.fromPlatform().then((info) {
      if (mounted) setState(() => _version = info.version);
    }, onError: (_) {});
  }

  @override
  Widget build(BuildContext context) {
    return Text(
      _version.isEmpty ? '' : 'v$_version',
      style: TextStyle(fontFamily: YggFonts.mono, fontSize: 10.5, letterSpacing: 1.2, color: YggColors.textFainter),
    );
  }
}
