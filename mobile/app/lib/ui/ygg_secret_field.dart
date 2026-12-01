import 'package:flutter/material.dart';

import '../l10n/app_strings.dart';

/// Text field for a key or token: hidden by default, with a button to check
/// what was typed. Autocorrect and suggestions stay off so the keyboard
/// doesn't learn the secret while it's visible.
class YggSecretField extends StatefulWidget {
  final TextEditingController controller;
  final String label;
  final ValueChanged<String>? onChanged;

  const YggSecretField({super.key, required this.controller, required this.label, this.onChanged});

  @override
  State<YggSecretField> createState() => _YggSecretFieldState();
}

class _YggSecretFieldState extends State<YggSecretField> {
  bool _visible = false;

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: widget.controller,
      obscureText: !_visible,
      autocorrect: false,
      enableSuggestions: false,
      keyboardType: TextInputType.visiblePassword,
      onChanged: widget.onChanged,
      decoration: InputDecoration(
        labelText: widget.label,
        suffixIcon: IconButton(
          icon: Icon(_visible ? Icons.visibility_off_outlined : Icons.visibility_outlined),
          tooltip: AppStrings.t(_visible ? 'secret.hide' : 'secret.show'),
          onPressed: () => setState(() => _visible = !_visible),
        ),
      ),
    );
  }
}
