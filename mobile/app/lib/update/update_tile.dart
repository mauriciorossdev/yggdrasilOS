import 'package:flutter/material.dart';

import '../l10n/app_strings.dart';
import '../theme/ygg_theme.dart';
import 'update_checker.dart';
import 'update_store.dart';

/// Settings row: turns the "new version available" notice on or off. Only in the GitHub build.
class UpdateTile extends StatefulWidget {
  const UpdateTile({super.key, this.checker});

  /// Replaced in tests; the app's own checker by default.
  final UpdateChecker? checker;

  @override
  State<UpdateTile> createState() => _UpdateTileState();
}

class _UpdateTileState extends State<UpdateTile> {
  late final UpdateChecker _checker = widget.checker ?? UpdateChecker.instance;
  bool _enabled = true;

  @override
  void initState() {
    super.initState();
    UpdateStore.isEnabled().then((v) {
      if (mounted) setState(() => _enabled = v);
    });
  }

  Future<void> _toggle(bool value) async {
    setState(() => _enabled = value);
    await _checker.setEnabled(value);
  }

  @override
  Widget build(BuildContext context) {
    return SwitchListTile(
      contentPadding: EdgeInsets.zero,
      secondary: Icon(Icons.system_update_alt, color: YggColors.accent),
      activeThumbColor: YggColors.accent,
      title: Text(AppStrings.t('update.toggleTitle'), style: TextStyle(color: YggColors.text)),
      subtitle: Text(AppStrings.t('update.toggleBody'), style: TextStyle(color: YggColors.textMuted, fontSize: 12)),
      value: _enabled,
      onChanged: _toggle,
    );
  }
}
