import 'dart:async';
import 'dart:convert';

import 'package:web_socket_channel/web_socket_channel.dart';

/// https -> wss, http -> ws (same rule as YggdrasilClient).
Uri wsUriFor(String baseUrl) {
  final parsed = Uri.parse(baseUrl);
  return parsed.replace(scheme: (parsed.scheme == 'https' || parsed.scheme == 'wss') ? 'wss' : 'ws');
}

/// One authenticated JSON-RPC call over a short-lived socket — no device-tool
/// registration or event stream, unlike YggdrasilClient.
Future<dynamic> hubRpc(
  String baseUrl,
  String apiKey,
  String method,
  Map<String, dynamic> params, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  final channel = WebSocketChannel.connect(wsUriFor(baseUrl));
  // A failed connect is reported here and on the stream; the stream handles it. Unheard, this one
  // surfaces as an unhandled error, possibly long after giving up.
  channel.ready.catchError((_) {});
  final done = Completer<dynamic>();
  final sub = channel.stream.listen(
    (data) {
      final msg = jsonDecode(data.toString());
      if (msg is! Map) return;
      if (msg['id'] == 'auth') {
        if (msg['error'] != null) {
          if (!done.isCompleted) done.completeError(StateError('unauthorized'));
          return;
        }
        channel.sink.add(jsonEncode({'id': 'call', 'method': method, 'params': params}));
      } else if (msg['id'] == 'call' && !done.isCompleted) {
        if (msg['error'] != null) {
          done.completeError(StateError((msg['error'] as Map)['message']?.toString() ?? 'error'));
        } else {
          done.complete(msg['result']);
        }
      }
    },
    onError: (Object e) {
      if (!done.isCompleted) done.completeError(e);
    },
    onDone: () {
      if (!done.isCompleted) done.completeError(StateError('connection closed'));
    },
  );
  try {
    channel.sink.add(jsonEncode({'id': 'auth', 'method': 'auth', 'params': {'apiKey': apiKey}}));
    return await done.future.timeout(timeout);
  } finally {
    // Not awaited: closing a socket that never connected only completes when the system gives up on
    // it (minutes for an address that swallows packets, e.g. the LAN one on mobile data), and that
    // would make [timeout] useless.
    unawaited(sub.cancel());
    unawaited(channel.sink.close().catchError((_) {}));
  }
}

/// True if a gateway answers at [baseUrl] and accepts [apiKey] within [timeout].
Future<bool> probeGateway(String baseUrl, String apiKey, {Duration timeout = const Duration(seconds: 3)}) async {
  try {
    await hubRpc(baseUrl, apiKey, 'workspace.info', const {}, timeout: timeout);
    return true;
  } catch (_) {
    return false;
  }
}

enum ProbeResult { ok, rejected, unreachable }

/// Like [probeGateway], telling a refused key from an address that does not answer.
Future<ProbeResult> probeKey(String baseUrl, String apiKey, {Duration timeout = const Duration(seconds: 3)}) async {
  try {
    await hubRpc(baseUrl, apiKey, 'workspace.info', const {}, timeout: timeout);
    return ProbeResult.ok;
  } on StateError catch (e) {
    return e.message == 'unauthorized' ? ProbeResult.rejected : ProbeResult.unreachable;
  } catch (_) {
    return ProbeResult.unreachable;
  }
}
