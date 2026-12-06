import '../gateway/gateway_settings.dart';
import '../profiles/connection_profile.dart';
import '../profiles/profile_store.dart';
import 'device_key.dart';
import 'hub_link.dart';
import 'hub_rpc.dart';

class HubProject {
  final String id;
  final String name;
  final int port;

  const HubProject(this.id, this.name, this.port);
}

/// One desktop as published in the hub (gateway desktops.list).
class HubDesktop {
  final String desktopId;
  final String name;
  final bool online;
  final int lastSeen;
  final List<HubProject> projects;
  final String? lan;
  final String? tailscale;
  final String? gatewayKey;

  /// The desktop keeps its tunnel socket open on the hub: reachable from any network.
  final bool tunnel;

  const HubDesktop({
    required this.desktopId,
    required this.name,
    required this.online,
    required this.lastSeen,
    required this.projects,
    this.lan,
    this.tailscale,
    this.gatewayKey,
    this.tunnel = false,
  });

  factory HubDesktop.fromJson(Map<String, dynamic> json) {
    final endpoints = (json['endpoints'] as Map?) ?? const {};
    return HubDesktop(
      desktopId: json['desktopId']?.toString() ?? '',
      name: json['name']?.toString() ?? 'Desktop',
      online: json['online'] == true,
      lastSeen: (json['lastSeen'] as num?)?.toInt() ?? 0,
      projects: ((json['projects'] as List?) ?? const [])
          .map((p) => (p as Map).cast<String, dynamic>())
          .map((p) => HubProject(p['id']?.toString() ?? '', p['name']?.toString() ?? '', (p['port'] as num?)?.toInt() ?? 0))
          .where((p) => p.id.isNotEmpty && p.port > 0)
          .toList(),
      lan: endpoints['lan']?.toString(),
      tailscale: endpoints['tailscale']?.toString(),
      gatewayKey: json['gatewayKey']?.toString(),
      tunnel: json['tunnel'] == true,
    );
  }

  /// Where to try a project's gateway, best first: direct paths are faster
  /// (Tailscale from any network, the LAN address on the same wifi); the hub
  /// tunnel works from anywhere as long as the desktop keeps it open.
  List<String> candidateBaseUrls(HubProject project, {String? hubUrl}) => [
        if (tailscale != null && tailscale!.isNotEmpty) 'http://$tailscale:${project.port}',
        if (lan != null && lan!.isNotEmpty) 'http://$lan:${project.port}',
        if (tunnel && hubUrl != null && hubUrl.isNotEmpty) tunnelBaseUrl(hubUrl, desktopId, project.id),
      ];
}

typedef KeyProber = Future<ProbeResult> Function(String baseUrl, String apiKey);

/// The hub relay path for one desktop project (packages/gateway/src/tunnel.ts).
String tunnelBaseUrl(String hubUrl, String desktopId, String projectId) =>
    '${hubUrl.replaceAll(RegExp(r'/+$'), '')}/tunnel/$desktopId/${Uri.encodeComponent(projectId)}';

bool isTunnelUrl(String baseUrl) => baseUrl.contains('/tunnel/');

Future<List<HubDesktop>> listHubDesktops(HubLink hub) async {
  final res = await hubRpc(hub.url, hub.key, 'desktops.list', const {});
  final list = (res is Map ? res['desktops'] : null) as List? ?? const [];
  return list.map((d) => HubDesktop.fromJson((d as Map).cast<String, dynamic>())).toList();
}

/// A desktop address that answered, and the key it accepted.
class Reached {
  final String url;
  final String key;

  const Reached(this.url, this.key);
}

/// First candidate address that answers, trying this phone's own key before the shared one.
Future<Reached?> reachDesktop(HubDesktop desktop, HubProject project,
    {String? hubUrl, KeyProber probe = probeKey, String? deviceKey}) async {
  final own = deviceKey ?? await DeviceKeys.read(desktop.desktopId);
  final shared = desktop.gatewayKey ?? '';
  for (final url in desktop.candidateBaseUrls(project, hubUrl: hubUrl)) {
    if (own != null) {
      final result = await probe(url, own);
      if (result == ProbeResult.ok) return Reached(url, own);
      // An address that does not answer would only cost a second timeout.
      if (result == ProbeResult.unreachable) continue;
    }
    if (await probe(url, shared) == ProbeResult.ok) return Reached(url, shared);
  }
  return null;
}

/// A project listed by its port, found again through the link directory: the direct "same host,
/// other port" guess only works on the desktop's own network.
Future<Reached?> reachByPort(List<HubDesktop> desktops, int port, {String? hubUrl, KeyProber probe = probeKey}) async {
  for (final d in desktops) {
    if (!d.online) continue;
    for (final p in d.projects) {
      if (p.port == port) return reachDesktop(d, p, hubUrl: hubUrl, probe: probe);
    }
  }
  return null;
}

/// Creates (or updates) the profile for [project] on [desktop] pointing at
/// [baseUrl] and makes Proyectos use that same connection.
/// With [switchChat] it also becomes the chat's active profile; without it
/// (picked from Proyectos) the chat stays where it was, unless nothing was active.
Future<ConnectionProfile> saveDesktopProfile(HubDesktop desktop, HubProject project, Reached reached, {bool switchChat = true}) async {
  ConnectionProfile? profile;
  for (final p in await ProfileStore.list()) {
    if (p.hubDesktopId == desktop.desktopId && p.hubProjectId == project.id) profile = p;
  }
  profile ??= ConnectionProfile(
    id: 'desk-${DateTime.now().millisecondsSinceEpoch}',
    name: '${desktop.name} · ${project.name}',
    type: ConnectionProfileType.gateway,
    hubDesktopId: desktop.desktopId,
    hubProjectId: project.id,
  );
  profile
    ..baseUrl = reached.url
    ..apiKey = reached.key;
  await ProfileStore.upsert(profile);
  await DeviceKeys.noteShared(desktop.desktopId, desktop.gatewayKey ?? '');
  if (switchChat || await ProfileStore.getActiveId() == null) await ProfileStore.setActiveId(profile.id);
  await GatewaySettingsStore.use(profile.id);
  return profile;
}

/// For a profile that came from the hub and stopped answering (the desktop
/// restarted, so its port changed): asks the hub where that project is now and
/// updates the profile. True if the address changed.
Future<bool> refreshHubProfile(ConnectionProfile profile, {KeyProber probe = probeKey}) async {
  if (!profile.isFromHub) return false;
  final hub = await HubStore.saved();
  if (hub == null) return false;
  final desktops = await listHubDesktops(hub);
  for (final d in desktops) {
    if (d.desktopId != profile.hubDesktopId || !d.online) continue;
    for (final p in d.projects) {
      if (p.id != profile.hubProjectId) continue;
      final reached = await reachDesktop(d, p, hubUrl: hub.url, probe: probe);
      if (reached == null || (reached.url == profile.baseUrl && reached.key == profile.apiKey)) return false;
      profile
        ..baseUrl = reached.url
        ..apiKey = reached.key;
      await ProfileStore.upsert(profile);
      await DeviceKeys.noteShared(d.desktopId, d.gatewayKey ?? '');
      return true;
    }
  }
  return false;
}
