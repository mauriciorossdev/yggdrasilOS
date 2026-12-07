import 'dart:async';

import 'package:flutter/material.dart';

import '../build_flavor.dart';
import '../gateway/gateway_settings.dart';
import '../hub/connect_flow.dart';
import '../hub/desktop_discovery.dart';
import '../hub/hub_scan_screen.dart';
import '../profiles/connection_profile.dart';
import '../services/assistant_visibility.dart';
import '../update/update_banner.dart';
import '../update/update_checker.dart';
import '../hub/hub_link.dart';
import '../l10n/app_strings.dart';
import '../pi/pi_chat_screen.dart';
import '../pi/pi_settings.dart';
import '../projects/new_project_sheet.dart';
import '../projects/project_detail_screen.dart';
import '../services/yggdrasil_client.dart';
import '../theme/ygg_theme.dart';
import '../ui/ui.dart';

/// Mirrors app-desktop's ProjectRecord (packages/app-desktop/src/main/
/// projects.ts) — id/name/path/createdAt/lastOpenedAt, as returned by the
/// gateway's projects.list.
class ProjectRecord {
  final String id;
  final String name;
  final String path;
  final int lastOpenedAt;

  /// Whether this project currently has a live gateway on the computer, and
  /// its port — added by the gateway's projects.list from
  /// main/openGateways.ts, lets a mobile client connect straight to that
  /// project's own gateway (see project_detail_screen.dart's Terminales tab)
  /// instead of guessing.
  final bool isOpen;
  final int? gatewayPort;

  ProjectRecord({
    required this.id,
    required this.name,
    required this.path,
    required this.lastOpenedAt,
    this.isOpen = false,
    this.gatewayPort,
  });

  factory ProjectRecord.fromJson(Map<String, dynamic> json) => ProjectRecord(
    id: json['id']?.toString() ?? '',
    name: json['name']?.toString() ?? '',
    path: json['path']?.toString() ?? '',
    lastOpenedAt: (json['lastOpenedAt'] as num?)?.toInt() ?? 0,
    isOpen: json['isOpen'] == true,
    gatewayPort: (json['gatewayPort'] as num?)?.toInt(),
  );
}

/// Read-only mirror of the desktop sidebar's collapsible "Projects" section —
/// managing a project (terminals, file tree, ...) stays a desktop-only
/// concern; this just lets the phone see what's there.
class ProjectsScreen extends StatefulWidget {
  /// The projects connection, handed over by whoever opens the screen. The home has none: it opens
  /// the saved one itself, and again when that choice changes.
  final YggdrasilClient? client;
  final bool home;
  final Listenable? reload;
  final VoidCallback? onSettings;

  const ProjectsScreen({super.key, this.client, this.home = false, this.reload, this.onSettings});

  @override
  State<ProjectsScreen> createState() => _ProjectsScreenState();
}

class _ProjectsScreenState extends State<ProjectsScreen> with WidgetsBindingObserver {
  static const _timeout = Duration(seconds: 8);

  late YggdrasilClient? _client = widget.client;

  /// Every computer the link knows, for the cards at the top of the home.
  List<HubDesktop> _computers = [];

  /// Home only: nothing saved to connect to yet.
  bool _unlinked = false;
  List<ProjectRecord> _projects = [];
  bool _loading = true;
  String? _error;

  /// Projects open on desktops published to the link server — when the
  /// configured gateway is that server itself, projects.list above is empty and
  /// these are the only ones there are.
  HubLink? _hub;
  List<HubDesktop> _desktops = [];
  String? _connecting; // "desktopId/projectId"
  String _query = '';

  @override
  void initState() {
    super.initState();
    widget.reload?.addListener(_load);
    if (widget.home) WidgetsBinding.instance.addObserver(this);
    _load();
  }

  @override
  void dispose() {
    widget.reload?.removeListener(_load);
    WidgetsBinding.instance.removeObserver(this);
    _client?.disconnect();
    super.dispose();
  }

  // The home stays up for days: computers and open projects change meanwhile.
  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) return;
    _load();
    // The banner only asks when it appears; the checker itself holds it to once a day.
    if (!isPlayBuild) unawaited(UpdateChecker.instance.start());
  }

  Future<dynamic> _listProjects() async {
    Future<dynamic> ask() async {
      final client = _client;
      if (client == null) return null;
      if (widget.home) await client.whenOpen(timeout: _timeout);
      return client.call('projects.list', {}, timeout: widget.home ? _timeout : null);
    }

    try {
      return await ask();
    } catch (_) {
      if (!widget.home || !await _followComputer()) rethrow;
      return ask();
    }
  }

  /// A restarted computer comes back on another port: asks the link where it is now.
  Future<bool> _followComputer() async {
    try {
      final connection = (await GatewaySettingsStore.load()).connection;
      if (connection == null || !await refreshHubProfile(connection)) return false;
      await _openSaved();
      return true;
    } catch (_) {
      return false;
    }
  }

  /// Home: follows the saved projects connection, keeping the open one while it has not changed
  /// (a project on screen may be using it).
  Future<void> _openSaved() async {
    var settings = await GatewaySettingsStore.load();
    // An address typed in an earlier version without ever turning Proyectos on: it is all this app
    // shows now. Never with a link, where the saved gateway may be the assistant's server.
    final typed = settings.connection;
    if (!settings.enabled && typed?.type == ConnectionProfileType.gateway && await HubStore.saved() == null) {
      await GatewaySettingsStore.use(typed!.id);
      settings = await GatewaySettingsStore.load();
    }
    // Gone meanwhile: a connection opened now would never be closed.
    if (!mounted) return;
    final current = _client;
    if (!settings.isReady) {
      current?.disconnect();
      _client = null;
    } else if (current == null || current.baseUrl != settings.baseUrl || current.apiKey != (settings.apiKey ?? '')) {
      current?.disconnect();
      _client = YggdrasilClient(baseUrl: settings.baseUrl, apiKey: settings.apiKey ?? '')..connectToMirror((_) {});
    }
    _unlinked = _client == null && await HubStore.current() == null;
  }

  Future<void> _load() async {
    if (!mounted) return;
    setState(() {
      _loading = _projects.isEmpty && _computers.isEmpty;
      _error = null;
    });
    if (widget.home) await _openSaved();
    final desktops = Future.wait([_loadDesktops(), if (AssistantVisibility.showLocalAndHost) _loadPi()]);
    try {
      final res = await _listProjects();
      final list =
          (res is Map ? res['projects'] : null) as List<dynamic>? ?? [];
      await desktops;
      if (!mounted) return;
      setState(() {
        _projects = list
            .map((e) => ProjectRecord.fromJson(e as Map<String, dynamic>))
            .toList();
        _loading = false;
      });
    } catch (e) {
      await desktops;
      if (!mounted) return;
      setState(() {
        _projects = [];
        _error = _desktopProjectCount > 0 || (widget.home && _computers.isNotEmpty) ? null : '$e';
        _loading = false;
      });
    }
  }

  Future<void> _loadDesktops() async {
    try {
      final hub = await HubStore.current();
      if (hub == null) {
        _computers = [];
        _desktops = [];
        return;
      }
      final desktops = await listHubDesktops(hub);
      _computers = desktops;
      _hub = hub;
      _desktops = desktops
          .where((d) => d.online && d.projects.isNotEmpty)
          .toList();
    } catch (_) {
      // The hub is optional here — the list just shows what projects.list had.
    }
  }

  /// Projects on the Raspberry Pi (term-bridge's projects.list), when it's set up.
  PiSettings? _pi;
  List<Map<String, dynamic>> _piProjects = [];

  Future<void> _loadPi() async {
    YggdrasilClient? client;
    try {
      final pi = await PiSettingsStore.load();
      if (!pi.isReady) return;
      await pi.connectNetwork();
      client = YggdrasilClient(baseUrl: pi.baseUrl, apiKey: pi.apiKey);
      client.connectToMirror((_) {});
      final res = await client.call('projects.list', {}, timeout: const Duration(seconds: 6));
      _pi = pi;
      _piProjects = ((res is Map ? res['projects'] : null) as List? ?? const [])
          .map((e) => (e as Map).cast<String, dynamic>())
          .toList();
    } catch (_) {
      // Pi offline or bridge not updated yet — the list just omits its section.
      _piProjects = [];
    } finally {
      client?.disconnect();
    }
  }

  List<Widget> _piSection() {
    if (_pi == null || _piProjects.isEmpty) return const [];
    return [
      YggSectionLabel(AppStrings.tp('newProject.onHost', {'host': _pi!.displayName})),
      YggListGroup(
        children: [
          for (final p in _piProjects)
            YggListRow(
              leading: const Icon(Icons.memory),
              title: p['name']?.toString() ?? '',
              trailing: p['alive'] == true ? YggChip(AppStrings.t('projects.chipOpen'), tone: YggChipTone.ready, dot: true) : null,
              onTap: () => Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => PiChatScreen(
                    settings: _pi!,
                    projectId: p['id']?.toString(),
                    projectName: p['name']?.toString(),
                  ),
                ),
              ),
            ),
        ],
      ),
      const SizedBox(height: 22),
    ];
  }

  int get _desktopProjectCount =>
      _desktops.fold(0, (n, d) => n + d.projects.length);

  /// Opens a desktop project through its own gateway (Tailscale, LAN, then
  /// the link server's tunnel) without touching the active profile, so the
  /// assistant keeps talking to that server.
  Future<void> _openDesktopProject(
    HubDesktop desktop,
    HubProject project,
  ) async {
    setState(() => _connecting = '${desktop.desktopId}/${project.id}');
    YggdrasilClient? client;
    try {
      final reached = await reachDesktop(desktop, project, hubUrl: _hub?.url);
      if (reached == null) {
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text(AppStrings.t('hub.unreachable'))),
          );
        }
        return;
      }
      client = YggdrasilClient(baseUrl: reached.url, apiKey: reached.key);
      client.connectToMirror((_) {});
      await client.call('health', {});
      // The link gives no folder: the project's own gateway does. Never a made-up one, as the
      // project screen sends it back to read sessions and Agent Flow.
      final info = await client.call('workspace.info', {});
      final folder = (info is Map ? info['workspaceRoot'] : null)?.toString() ?? '';
      if (!mounted) return;
      setState(() => _connecting = null);
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => ProjectDetailScreen(
            client: client!,
            projectClient: client,
            project: ProjectRecord(
              id: project.id,
              name: project.name,
              path: folder,
              lastOpenedAt: 0,
              isOpen: true,
              gatewayPort: project.port,
            ),
          ),
        ),
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('${AppStrings.t('common.errorPrefix')}: $e')),
        );
      }
    } finally {
      client?.disconnect();
      if (mounted) setState(() => _connecting = null);
    }
  }

  List<Widget> _desktopSection() {
    if (!_desktops.any((d) => d.projects.any(_matchesHub))) return const [];
    return [
      YggSectionLabel(AppStrings.t('hub.onComputers')),
      YggListGroup(
        children: [
          for (final d in _desktops)
            for (final p in d.projects.where(_matchesHub))
              YggListRow(
                leading: const Icon(Icons.computer),
                title: p.name,
                subtitle: _connecting == '${d.desktopId}/${p.id}' ? AppStrings.t('hub.connectingProject') : d.name,
                trailing: _connecting == '${d.desktopId}/${p.id}'
                    ? SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2, color: YggColors.accent))
                    : YggChip(AppStrings.t('projects.chipOpen'), tone: YggChipTone.ready, dot: true),
                onTap: _connecting == null ? () => _openDesktopProject(d, p) : null,
              ),
        ],
      ),
      const SizedBox(height: 22),
    ];
  }

  /// Computers (and the Pi) a new project can be created on from here.
  Future<List<NewProjectTarget>> _newProjectTargets() async {
    final targets = <NewProjectTarget>[];
    // The gateway this screen is connected to, when it's a desktop one (its
    // projects.list is only non-empty on a desktop).
    if (_projects.isNotEmpty) {
      targets.add(
        desktopTarget(
          label: AppStrings.t('newProject.thisComputer'),
          connect: () async => _client!,
          // This screen's own connection: it keeps listing and opening projects afterwards.
          ownsClient: false,
        ),
      );
    }
    for (final d in _desktops) {
      final project = d.projects.first;
      targets.add(
        desktopTarget(
          label: d.name,
          connect: () async {
            final reached = await reachDesktop(d, project, hubUrl: _hub?.url);
            if (reached == null) throw AppStrings.t('hub.unreachable');
            final client = YggdrasilClient(baseUrl: reached.url, apiKey: reached.key);
            client.connectToMirror((_) {});
            return client;
          },
        ),
      );
    }
    if (AssistantVisibility.showLocalAndHost) {
      final pi = await PiSettingsStore.load();
      if (pi.isReady && mounted) targets.add(piTarget(context, pi));
    }
    return targets;
  }

  Future<void> _newProject() async {
    final targets = await _newProjectTargets();
    if (!mounted) return;
    if (targets.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(AppStrings.t('newProject.noTargets'))),
      );
      return;
    }
    final created = await showNewProjectSheet(context, targets);
    if (created == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(AppStrings.t('newProject.created'))),
      );
      _load();
    }
  }

  void _openDetail(ProjectRecord project) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            ProjectDetailScreen(client: _client!, project: project),
      ),
    );
  }

  bool _matchesHub(HubProject p) => _query.isEmpty || p.name.toLowerCase().contains(_query.toLowerCase());

  bool _matches(ProjectRecord p) {
    if (_query.isEmpty) return true;
    final q = _query.toLowerCase();
    return p.name.toLowerCase().contains(q) || p.path.toLowerCase().contains(q);
  }

  /// The open project, highlighted: its own card instead of a row in the list.
  Widget _openProjectCard(ProjectRecord project) {
    return YggCard(
      radius: YggRadius.lg,
      color: YggColors.surface,
      onTap: () => _openDetail(project),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(color: YggColors.accentSoft, borderRadius: BorderRadius.circular(YggRadius.md)),
            child: Icon(Icons.folder_outlined, size: 20, color: YggColors.accent),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(project.name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: YggColors.text)),
                const SizedBox(height: 3),
                Text(compactPath(project.path), maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(fontFamily: YggFonts.mono, fontSize: 11, color: YggColors.textMuted)),
              ],
            ),
          ),
          const SizedBox(width: 8),
          YggChip(AppStrings.t('projects.chipOpen'), tone: YggChipTone.ready, dot: true),
        ],
      ),
    );
  }

  Future<void> _openComputers() async {
    await ConnectFlow.open(context, forProjects: true);
    if (mounted) _load();
  }

  Future<void> _scan() async {
    final linked = await Navigator.push<bool>(context, MaterialPageRoute(builder: (_) => const HubScanScreen()));
    // Learned a link: the app's connections follow it, then pick a computer.
    if (linked == true && mounted) await _openComputers();
  }

  List<Widget> _computerCards() => [
        if (_computers.isNotEmpty) ...[
          YggSectionLabel(AppStrings.t('hub.myComputers')),
          YggListGroup(
            children: [
              for (final d in _computers)
                YggListRow(
                  leading: const Icon(Icons.computer),
                  title: d.name,
                  trailing: d.online
                      ? YggChip(AppStrings.t('hub.online'), tone: YggChipTone.ready, dot: true)
                      : YggChip(AppStrings.t('hub.offline')),
                  onTap: _openComputers,
                ),
            ],
          ),
          const SizedBox(height: 22),
        ],
      ];

  Widget _connectFirst() => YggEmptyState(
        icon: Icons.computer,
        message: AppStrings.t('home.connectFirst'),
        action: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            FilledButton.icon(
              onPressed: _scan,
              icon: const Icon(Icons.qr_code_scanner),
              label: Text(AppStrings.t('hub.scanTitle')),
            ),
            const SizedBox(height: 8),
            TextButton(onPressed: _openComputers, child: Text(AppStrings.t('connect.manual'))),
          ],
        ),
      );

  Widget _content() {
    if (_loading) return Center(child: CircularProgressIndicator(color: YggColors.accent));
    if (_error != null) {
      return YggEmptyState(
        icon: Icons.error_outline,
        message: '${AppStrings.t('common.errorPrefix')}: $_error',
        action: OutlinedButton(onPressed: _load, child: Text(AppStrings.t('common.retry'))),
      );
    }
    if (widget.home && _unlinked) return _connectFirst();
    final nothing = _projects.isEmpty && _desktops.isEmpty && _piProjects.isEmpty && !(widget.home && _computers.isNotEmpty);
    if (nothing && widget.home) {
      return YggEmptyState(
        icon: Icons.folder_open_outlined,
        message: AppStrings.t(_client == null ? 'hub.unreachable' : 'projects.empty'),
        action: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            OutlinedButton(onPressed: _load, child: Text(AppStrings.t('common.retry'))),
            TextButton(onPressed: _openComputers, child: Text(AppStrings.t('hub.myComputers'))),
          ],
        ),
      );
    }
    if (nothing) {
      return YggEmptyState(icon: Icons.folder_open_outlined, message: AppStrings.t('projects.empty'));
    }

    // Open projects reach the phone twice, from the link and from the projects connection (same
    // ids): shown once, from the link, which also works away from the computer's network.
    final listed = {for (final d in _desktops) for (final p in d.projects) p.id};
    final visible = _projects.where((p) => !listed.contains(p.id) && _matches(p)).toList();
    final open = visible.where((p) => p.isOpen).toList();
    final rest = visible.where((p) => !p.isOpen).toList();
    return RefreshIndicator(
      onRefresh: _load,
      color: YggColors.accent,
      child: ListView(
        padding: const EdgeInsets.fromLTRB(16, 8, 16, 96),
        children: [
          if (widget.home) ..._computerCards(),
          if (_projects.isNotEmpty) ...[
            YggSearchField(hint: AppStrings.t('projects.searchHint'), onChanged: (v) => setState(() => _query = v.trim())),
            const SizedBox(height: 18),
          ],
          ..._desktopSection(),
          ..._piSection(),
          if (open.isNotEmpty) ...[
            YggSectionLabel(AppStrings.t('projects.openOnDesktop')),
            for (final project in open) ...[_openProjectCard(project), const SizedBox(height: 10)],
            const SizedBox(height: 12),
          ],
          if (rest.isNotEmpty) ...[
            YggSectionLabel(AppStrings.tp('projects.allProjects', {'n': '${rest.length}'})),
            YggListGroup(
              children: [
                for (final project in rest)
                  YggListRow(
                    title: project.name,
                    subtitle: compactPath(project.path),
                    subtitleMono: true,
                    subtitleLines: 1,
                    value: project.lastOpenedAt > 0 ? yggTimeAgo(project.lastOpenedAt) : null,
                    onTap: () => _openDetail(project),
                  ),
              ],
            ),
          ],
          if (_query.isNotEmpty && visible.isEmpty && !_desktops.any((d) => d.projects.any(_matchesHub)))
            Padding(
              padding: const EdgeInsets.only(top: 40),
              child: YggEmptyState(icon: Icons.search_off, message: AppStrings.t('projects.noMatches')),
            ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return YggScreen(
      title: widget.home ? 'Yggdrasil' : AppStrings.t('common.projects'),
      actions: [
        if (widget.onSettings != null)
          YggIconButton(icon: Icons.settings_outlined, tooltip: AppStrings.t('settings.title'), onTap: widget.onSettings),
      ],
      floatingActionButton: widget.home && _unlinked
          ? null
          : FloatingActionButton.extended(
              onPressed: _newProject,
              icon: const Icon(Icons.add),
              label: Text(AppStrings.t('newProject.fab')),
            ),
      // Above every state of the home, also the empty and the unreachable ones.
      body: widget.home && !isPlayBuild
          ? Column(children: [const UpdateBanner(), Expanded(child: _content())])
          : _content(),
    );
  }
}
