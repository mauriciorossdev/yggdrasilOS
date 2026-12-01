import 'package:flutter/material.dart';

import '../theme/ygg_theme.dart';

/// Keeps every screen above Android's navigation bar. Android 15 draws apps
/// edge to edge, and a list with its own padding doesn't reserve that space.
/// The top is left alone: app bars already handle the status bar.
class YggSystemInsets extends StatelessWidget {
  final Widget child;

  const YggSystemInsets({super.key, required this.child});

  @override
  Widget build(BuildContext context) {
    return ColoredBox(
      color: YggColors.bg,
      child: SafeArea(top: false, child: child),
    );
  }
}
