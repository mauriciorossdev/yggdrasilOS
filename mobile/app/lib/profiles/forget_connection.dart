import '../gateway/gateway_settings.dart';
import '../hub/device_key.dart';
import '../hub/hub_link.dart';
import '../hub/hub_rpc.dart';
import '../services/yggdrasil_client.dart';
import 'connection_profile.dart';
import 'profile_store.dart';

/// Everything that goes away with a connection: the connection, the QR link
/// when it is the link's own, and the choice of Proyectos if it pointed at it.
class ForgetPlan {
  final List<ConnectionProfile> profiles;
  final bool link;
  final bool projects;

  /// Computers that stay but can no longer be found again through the link
  /// after a restart changes their port (refreshHubProfile needs it).
  final List<ConnectionProfile> stranded;

  const ForgetPlan({this.profiles = const [], this.link = false, this.projects = false, this.stranded = const []});
}

/// Removing one saved connection. A copy stays only while another saved
/// connection still uses it.
Future<ForgetPlan> planForgetProfile(ConnectionProfile profile) async {
  final hub = await HubStore.saved();
  // The link server's own connection is the link: they go together.
  if (hub != null && profileRole(profile, hub) == ProfileRole.assistant) return _plan(hub, extra: profile);

  final remaining = (await ProfileStore.list()).where((p) => p.id != profile.id).toList();
  final isGateway = profile.type == ConnectionProfileType.gateway;
  // A local link has no connection of its own: it goes with the last one using its key.
  var link = false;
  if (hub != null && hub.local && isGateway && await DeviceKeys.sharedKeyOf(profile) == hub.key) {
    final others = await Future.wait(remaining.map(DeviceKeys.sharedKeyOf));
    link = !others.contains(hub.key);
  }
  final projects = await GatewaySettingsStore.saved();
  return ForgetPlan(
    profiles: [profile],
    link: link,
    stranded: link ? remaining.where((p) => p.isFromHub).toList() : const [],
    projects: projects?.connectionId == profile.id,
  );
}

/// Forgetting the QR link: its key and every connection that carries it.
Future<ForgetPlan> planForgetLink() async {
  final hub = await HubStore.saved();
  return hub == null ? const ForgetPlan() : _plan(hub);
}

Future<ForgetPlan> _plan(HubLink hub, {ConnectionProfile? extra}) async {
  final all = await ProfileStore.list();
  final removed = <ConnectionProfile>[];
  for (final p in all) {
    final carries = p.type == ConnectionProfileType.gateway &&
        ((hub.key.isNotEmpty && await DeviceKeys.sharedKeyOf(p) == hub.key) || profileRole(p, hub) == ProfileRole.assistant);
    if (p.id == extra?.id || carries) removed.add(p);
  }
  final projects = await GatewaySettingsStore.saved();
  return ForgetPlan(
    profiles: removed,
    link: true,
    stranded: all.where((p) => p.isFromHub && !removed.contains(p)).toList(),
    projects: projects?.connectionId != null && removed.any((p) => p.id == projects!.connectionId),
  );
}

/// Asks the gateway at [baseUrl] to stop sending notifications to this phone.
typedef PushUnregister = Future<void> Function(String baseUrl, String apiKey);

Future<void> unregisterPush(String baseUrl, String apiKey) async {
  final deviceId = await YggdrasilClient(baseUrl: baseUrl, apiKey: apiKey).getOrCreateDeviceId();
  const limit = Duration(seconds: 6);
  try {
    await hubRpc(baseUrl, apiKey, 'push.unregister', {'deviceId': deviceId}, timeout: limit).timeout(limit);
  } on StateError catch (e) {
    // A gateway without notifications has nothing to remove.
    if (!e.message.contains('push is not available')) rethrow;
  }
}

/// Removes everything in [plan], then tells each server left behind to stop
/// notifying this phone. Returns the names of those that couldn't be told.
/// [onRemoved] runs once the phone is clean and is awaited before any server is
/// contacted: the live connection has to be dropped there, or a reconnect would
/// register for notifications again.
Future<List<String>> forget(ForgetPlan plan, {PushUnregister unregister = unregisterPush, Future<void> Function()? onRemoved}) async {
  for (final profile in plan.profiles) {
    await ProfileStore.delete(profile.id);
  }
  if (plan.link) await HubStore.clear();
  if (plan.projects) await GatewaySettingsStore.clear();
  await onRemoved?.call();

  final remaining = await ProfileStore.list();
  // This phone's own key goes with the last connection to that computer.
  for (final p in plan.profiles) {
    final id = p.hubDesktopId ?? '';
    if (id.isNotEmpty && !remaining.any((r) => r.hubDesktopId == id)) await DeviceKeys.forget(id);
  }
  final gone = <String, ConnectionProfile>{};
  for (final p in plan.profiles) {
    final url = p.baseUrl ?? '';
    // A server another saved connection still points at keeps notifying.
    if (p.type != ConnectionProfileType.gateway || url.isEmpty || remaining.any((r) => sameAddress(r.baseUrl, url))) continue;
    gone[url] = p;
  }
  final failed = <String>[];
  await Future.wait(gone.entries.map((entry) async {
    try {
      await unregister(entry.key, entry.value.apiKey ?? '');
    } catch (_) {
      // Computers don't send notifications of their own and are often off or
      // on a new port: not worth a warning.
      if (!entry.value.isFromHub) failed.add(entry.value.name);
    }
  }));
  return failed;
}
