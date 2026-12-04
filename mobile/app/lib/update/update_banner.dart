import 'dart:async';

import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_strings.dart';
import '../theme/ygg_theme.dart';
import '../ui/ui.dart';
import 'app_update.dart';
import 'update_checker.dart';

/// On the home screen: "A new version is available", with a button to the release page and "Not now".
/// Mounting it is what starts the check (once a day at most), so it only runs where this is shown.
class UpdateBanner extends StatefulWidget {
  const UpdateBanner({super.key, this.checker, this.open});

  /// Replaced in tests; the app's own checker by default.
  final UpdateChecker? checker;

  /// Opens the release page. Replaced in tests.
  final Future<void> Function(String url)? open;

  @override
  State<UpdateBanner> createState() => _UpdateBannerState();
}

class _UpdateBannerState extends State<UpdateBanner> {
  late final UpdateChecker _checker = widget.checker ?? UpdateChecker.instance;

  @override
  void initState() {
    super.initState();
    unawaited(_checker.start());
  }

  Future<void> _open(String url) async {
    final open = widget.open;
    if (open != null) return open(url);
    await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  }

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<UpdateInfo?>(
      valueListenable: _checker.available,
      builder: (context, info, _) {
        if (info == null) return const SizedBox.shrink();
        return Padding(
          padding: const EdgeInsets.fromLTRB(40, 28, 40, 0),
          child: Column(
            children: [
              Text(
                AppStrings.tp('update.available', {'version': info.version.toString()}),
                textAlign: TextAlign.center,
                style: TextStyle(color: YggColors.textMuted, fontSize: 13.5),
              ),
              const SizedBox(height: 12),
              YggNavButton(
                primary: true,
                icon: Icons.system_update_alt,
                label: AppStrings.t('update.view'),
                onTap: () => unawaited(_open(info.releaseUrl)),
              ),
              TextButton(
                onPressed: () => unawaited(_checker.dismiss()),
                child: Text(AppStrings.t('update.later'), style: TextStyle(color: YggColors.textMuted)),
              ),
            ],
          ),
        );
      },
    );
  }
}
