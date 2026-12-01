import 'dart:async';

import 'package:flutter/material.dart';

import '../hub/connect_flow.dart';
import '../l10n/app_strings.dart';
import 'connection_profile.dart';
import 'forget_connection.dart';
import 'profile_editor_screen.dart';
import 'profile_store.dart';
import '../hub/desktops_screen.dart';
import '../hub/hub_link.dart';

/// Manual profile selector (remote-access-analysis.md §1.1) — the user picks
/// which saved connection to use by hand, no auto-failover. This screen only
/// manages the list + which profile is marked active; actually switching the
/// live connection over to a selected profile is separate follow-up work
/// (standalone tool-loop for provider-directo profiles isn't built yet).
class ProfilesScreen extends StatefulWidget {
  const ProfilesScreen({super.key});

  @override
  State<ProfilesScreen> createState() => _ProfilesScreenState();
}

class _ProfilesScreenState extends State<ProfilesScreen> {
  List<ConnectionProfile> _profiles = [];
  String? _activeId;
  HubLink? _hub;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _loading = true);
    final profiles = await ProfileStore.list();
    final activeId = await ProfileStore.getActiveId();
    final hub = await HubStore.saved();
    if (!mounted) return;
    setState(() {
      _hub = hub;
      _profiles = profiles;
      _activeId = activeId;
      _loading = false;
    });
  }

  Future<void> _setActive(ConnectionProfile profile) async {
    await ProfileStore.setActiveId(profile.id);
    if (!mounted) return;
    setState(() => _activeId = profile.id);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: Text(AppStrings.tp('dialog.activeProfileSnackbar', {'name': profile.name}))),
    );
  }

  Future<void> _newProfile() async {
    final created = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => const ProfileEditorScreen()),
    );
    if (created == true) _load();
  }

  Future<void> _editProfile(ConnectionProfile profile) async {
    final edited = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => ProfileEditorScreen(existing: profile)),
    );
    if (edited == true) _load();
  }

  Future<void> _deleteProfile(ConnectionProfile profile) async {
    final plan = await planForgetProfile(profile);
    if (!mounted) return;
    final others = plan.profiles.where((p) => p.id != profile.id).map((p) => p.name).join(', ');
    await _confirmForget(
      plan,
      title: AppStrings.t('dialog.deleteProfileTitle'),
      action: AppStrings.t('common.delete'),
      lines: [
        AppStrings.tp('dialog.deleteProfileConfirm', {'name': profile.name}),
        if (plan.link) AppStrings.t('forget.alsoLink'),
        if (others.isNotEmpty) AppStrings.tp('forget.alsoProfiles', {'names': others}),
        if (plan.projects) AppStrings.t('forget.projects'),
        ..._consequences(plan),
        if (profile.type == ConnectionProfileType.direct) AppStrings.t('forget.localChats'),
      ],
    );
  }

  Future<void> _forgetLink() async {
    final plan = await planForgetLink();
    if (!mounted) return;
    final names = plan.profiles.map((p) => p.name).join(', ');
    await _confirmForget(
      plan,
      title: AppStrings.t('forget.linkTitle'),
      action: AppStrings.t('forget.action'),
      lines: [
        AppStrings.t('forget.linkBody'),
        if (names.isNotEmpty) AppStrings.tp('forget.alsoProfiles', {'names': names}),
        if (plan.projects) AppStrings.t('forget.projects'),
        ..._consequences(plan),
      ],
    );
  }

  List<String> _consequences(ForgetPlan plan) => [
        if (plan.stranded.isNotEmpty) AppStrings.tp('forget.stranded', {'names': plan.stranded.map((p) => p.name).join(', ')}),
        if (plan.profiles.any((p) => p.id == _activeId)) AppStrings.t('forget.inUse'),
      ];

  Future<void> _confirmForget(ForgetPlan plan, {required String title, required String action, required List<String> lines}) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(title),
        content: Text(lines.join('\n\n')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: Text(AppStrings.t('common.cancel'))),
          ElevatedButton(onPressed: () => Navigator.pop(context, true), child: Text(action)),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    final failed = await forget(plan, onRemoved: () async {
      // Not awaited: it only ends once the next connection is up. The old one
      // is dropped right away, which is what matters here.
      unawaited(ConnectFlow.onProfileChanged?.call());
      if (mounted) unawaited(_load());
    });
    if (failed.isNotEmpty) {
      messenger.showSnackBar(SnackBar(content: Text(AppStrings.tp('forget.pushFailed', {'names': failed.join(', ')}))));
    }
  }

  Future<void> _connectComputer() async {
    await Navigator.push(context, MaterialPageRoute(builder: (_) => const DesktopsScreen()));
    _load();
  }

  Widget _buildList() {
    return _profiles.isEmpty
        ? Center(
            child: Padding(
              padding: const EdgeInsets.all(32),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    AppStrings.t('profiles.empty'),
                    textAlign: TextAlign.center,
                  ),
                  const SizedBox(height: 16),
                  ElevatedButton.icon(
                    onPressed: _newProfile,
                    icon: const Icon(Icons.add),
                    label: Text(AppStrings.t('profiles.newProfile')),
                  ),
                ],
              ),
            ),
          )
        : ListView.separated(
            itemCount: _profiles.length,
            separatorBuilder: (_, _) => const Divider(height: 1),
            itemBuilder: (context, i) {
              final profile = _profiles[i];
              final isActive = profile.id == _activeId;
              return ListTile(
                leading: Icon(profileIcon(profile, _hub)),
                title: Text(profile.name.isNotEmpty ? profile.name : AppStrings.t('profiles.unnamed')),
                subtitle: Text(profileSubtitle(profile, _hub)),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (isActive)
                      Padding(
                        padding: const EdgeInsets.only(right: 4),
                        child: Icon(Icons.check_circle, color: Theme.of(context).colorScheme.primary),
                      ),
                    PopupMenuButton<String>(
                      onSelected: (value) {
                        if (value == 'edit') _editProfile(profile);
                        if (value == 'delete') _deleteProfile(profile);
                      },
                      itemBuilder: (context) => [
                        PopupMenuItem(value: 'edit', child: Text(AppStrings.t('common.edit'))),
                        PopupMenuItem(value: 'delete', child: Text(AppStrings.t('common.delete'))),
                      ],
                    ),
                  ],
                ),
                onTap: () => _setActive(profile),
              );
            },
          );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(AppStrings.t('profiles.title')),
      ),
      body: _loading
          ? const Center(child: CircularProgressIndicator())
          : Column(
              children: [
                // The QR path used to be two unlabeled app-bar icons; it's the main
                // way in (connection-ux-review-2026-11-25.md §B), so it gets a row.
                ListTile(
                  leading: Icon(Icons.qr_code_scanner, color: Theme.of(context).colorScheme.primary),
                  title: Text(AppStrings.t('connect.cta')),
                  subtitle: Text(AppStrings.t('connect.ctaSubtitle')),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: _connectComputer,
                ),
                if (_hub != null)
                  ListTile(
                    leading: const Icon(Icons.link_off),
                    title: Text(AppStrings.t('forget.linkAction')),
                    onTap: _forgetLink,
                  ),
                const Divider(height: 1),
                Expanded(child: _buildList()),
              ],
            ),
      floatingActionButton: _profiles.isEmpty
          ? null
          : FloatingActionButton.extended(
              onPressed: _newProfile,
              icon: const Icon(Icons.add),
              label: Text(AppStrings.t('profiles.newProfile')),
            ),
    );
  }
}
