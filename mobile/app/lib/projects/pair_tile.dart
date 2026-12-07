import 'dart:async';

import 'package:flutter/material.dart';

import '../hub/connect_flow.dart';
import '../hub/device_key.dart';
import '../l10n/app_strings.dart';
import '../services/yggdrasil_client.dart';

/// Asks this computer for a key of the phone's own, showing the code to compare there.
Future<void> askForDeviceKey(BuildContext context, YggdrasilClient client) async {
  // The name is what the computer shows when revoking, so each phone needs its own.
  final name = await showDialog<String>(context: context, builder: (_) => const _NameDialog());
  if (name == null || !context.mounted) return;
  final code = ValueNotifier<String?>(null);
  var open = true;
  showDialog<void>(
    context: context,
    builder: (dialog) => AlertDialog(
      title: Text(AppStrings.t('pair.title')),
      content: ValueListenableBuilder<String?>(
        valueListenable: code,
        builder: (_, value, _) => Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(AppStrings.t('pair.compare')),
            const SizedBox(height: 16),
            value == null
                ? const CircularProgressIndicator()
                : Text(value, style: const TextStyle(fontSize: 28, letterSpacing: 6, fontWeight: FontWeight.bold)),
          ],
        ),
      ),
      actions: [TextButton(onPressed: () => Navigator.pop(dialog), child: Text(AppStrings.t('pair.close')))],
    ),
  ).then((_) => open = false);

  String result;
  try {
    final ok = await pairWithDesktop(client, name, (c) => code.value = c);
    result = ok ? 'pair.done' : 'pair.rejected';
    // The app's own connection (chat) moves to the new key too, without a restart.
    if (ok) unawaited(ConnectFlow.onProfileChanged?.call());
  } catch (e) {
    // An older desktop does not know the request; a lost connection ends up here too.
    result = '$e'.contains('already has its own key') ? 'pair.already' : 'pair.failed';
  }
  if (!context.mounted) return;
  if (open) Navigator.of(context, rootNavigator: true).pop();
  ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(AppStrings.t(result))));
}

class _NameDialog extends StatefulWidget {
  const _NameDialog();

  @override
  State<_NameDialog> createState() => _NameDialogState();
}

class _NameDialogState extends State<_NameDialog> {
  final _name = TextEditingController(text: 'Android');

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(AppStrings.t('pair.nameTitle')),
        content: TextField(controller: _name, autofocus: true, maxLength: 80),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(AppStrings.t('pair.close'))),
          TextButton(
            onPressed: () => Navigator.pop(context, _name.text.trim().isEmpty ? 'Android' : _name.text.trim()),
            child: Text(AppStrings.t('pair.ask')),
          ),
        ],
      );
}
