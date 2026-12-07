import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The app is the remote control of Yggdrasil on a computer; the assistant (chats, voice, phone tools)
/// is shown only if turned on (notes/yggdrasil-mobile/app-enfocada-escritorio-diseno.md).
class AssistantVisibility {
  static const _key = 'yggdrasil_pref_show_assistant';

  static final ValueNotifier<bool> shown = ValueNotifier<bool>(false);

  /// Projects on this phone (Termux) and the Host chat: kept in the code, off the screens for now.
  static bool showLocalAndHost = false;

  static Future<void> load() async {
    final prefs = await SharedPreferences.getInstance();
    shown.value = prefs.getBool(_key) ?? false;
  }

  static Future<void> set(bool value) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setBool(_key, value);
    shown.value = value;
  }
}
