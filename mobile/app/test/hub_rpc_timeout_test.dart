import 'dart:io';

import 'package:app/hub/hub_rpc.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('gives up on time when the address accepts the connection but never answers', () async {
    // A server that takes the socket and never replies to the upgrade, like a path that swallows packets.
    final server = await ServerSocket.bind('127.0.0.1', 0);
    final held = <Socket>[];
    server.listen(held.add);
    final watch = Stopwatch()..start();
    final result = await probeKey('http://127.0.0.1:${server.port}', 'k', timeout: const Duration(milliseconds: 300));
    expect(result, ProbeResult.unreachable);
    expect(watch.elapsed, lessThan(const Duration(seconds: 3)));
    for (final s in held) {
      s.destroy();
    }
    await server.close();
  }, timeout: const Timeout(Duration(seconds: 20)));
}
