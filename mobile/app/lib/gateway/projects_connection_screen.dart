import 'package:flutter/material.dart';

import '../l10n/app_strings.dart';
import '../profiles/connection_profile.dart';
import '../profiles/profile_store.dart';
import '../profiles/profiles_screen.dart';
import '../theme/ygg_theme.dart';
import '../ui/ui.dart';
import 'gateway_settings.dart';

/// Ajustes > "Proyectos usa…": which saved connection Proyectos talks to,
/// chosen apart from the one the chat uses.
class ProjectsConnectionScreen extends StatefulWidget {
  const ProjectsConnectionScreen({super.key});

  @override
  State<ProjectsConnectionScreen> createState() => _ProjectsConnectionScreenState();
}

class _ProjectsConnectionScreenState extends State<ProjectsConnectionScreen> {
  List<ConnectionProfile> _gateways = [];
  GatewaySettings? _settings;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final profiles = await ProfileStore.list();
    final settings = await GatewaySettingsStore.load();
    if (!mounted) return;
    setState(() {
      _gateways = profiles.where((p) => p.type == ConnectionProfileType.gateway).toList();
      _settings = settings;
    });
  }

  Future<void> _choose(String? id) async {
    if (id == null) {
      await GatewaySettingsStore.turnOff();
    } else {
      await GatewaySettingsStore.use(id);
    }
    await _load();
  }

  Future<void> _manage() async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => const ProfilesScreen()));
    await _load();
  }

  @override
  Widget build(BuildContext context) {
    final settings = _settings;
    return Scaffold(
      appBar: AppBar(title: Text(AppStrings.t('projectsUses.title'))),
      body: settings == null
          ? const Center(child: CircularProgressIndicator())
          : ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Text(AppStrings.t('projectsUses.subtitle'), style: TextStyle(fontSize: 12, color: YggColors.textFainter)),
                const SizedBox(height: 12),
                YggListGroup(
                  children: [
                    _option(title: AppStrings.t('projectsUses.none'), selected: !settings.enabled, onTap: () => _choose(null)),
                    for (final p in _gateways)
                      _option(
                        title: p.name,
                        subtitle: p.subtitle,
                        selected: settings.enabled && settings.connectionId == p.id,
                        onTap: () => _choose(p.id),
                      ),
                  ],
                ),
                if (_gateways.isEmpty) ...[
                  const SizedBox(height: 12),
                  Text(AppStrings.t('projectsUses.empty'), style: TextStyle(fontSize: 12, color: YggColors.textFainter)),
                ],
                if (settings.enabled && settings.connection == null) ...[
                  const SizedBox(height: 12),
                  Text(AppStrings.t('projectsUses.missing'), style: TextStyle(fontSize: 12, color: YggColors.accent)),
                ],
                const SizedBox(height: 16),
                ElevatedButton(onPressed: _manage, child: Text(AppStrings.t('projectsUses.manage'))),
              ],
            ),
    );
  }

  Widget _option({required String title, String? subtitle, required bool selected, required VoidCallback onTap}) {
    return YggListRow(
      title: title,
      subtitle: subtitle,
      subtitleMono: false,
      trailing: selected ? Icon(Icons.check, color: YggColors.accent) : null,
      chevron: false,
      onTap: onTap,
    );
  }
}
