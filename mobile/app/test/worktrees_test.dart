import 'package:app/l10n/app_strings.dart';
import 'package:app/worktrees/worktree_models.dart';
import 'package:app/worktrees/worktrees_tab.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'fake_client.dart';

class Client extends FakeClient {
  Client(super.handlers);
  final List<(String, Map<String, dynamic>)> sent = [];

  @override
  Future<void> whenDeviceRegistered({Duration timeout = const Duration(seconds: 10)}) async {}

  @override
  Future<dynamic> call(String method, Map<String, dynamic> params, {Duration? timeout}) {
    sent.add((method, params));
    return super.call(method, params);
  }
}

const untrusted = {'message': 'git.repos: only available to the local app or a trusted device'};

Map<String, dynamic> repos() => {
  'workspaceRoot': '/work/app',
  'repos': [
    {'path': '.', 'name': 'app', 'relation': 'root'},
  ],
};

Map<String, dynamic> worktrees() => {
  'base': 'main',
  'worktrees': [
    {
      'path': '/work/app/.yggdrasil/worktrees/login',
      'branch': 'ygg/login',
      'main': false,
      'changes': 3,
      'ahead': 2,
      'claudeSession': {'alive': true},
    },
    {'path': '/elsewhere/manual', 'branch': 'manual', 'main': false, 'changes': 0, 'ahead': 0},
    {'path': '/work/app', 'branch': 'main', 'main': true, 'changes': 0, 'ahead': 0},
  ],
};

Map<String, dynamic Function(Map<String, dynamic>)> readHandlers() => {
  'git.repos': (_) => repos(),
  'git.worktrees': (_) => worktrees(),
  'git.status2': (_) => {
    'changes': [
      {'path': 'lib/login.dart', 'index': '.', 'worktree': 'M', 'kind': 'changed'},
      {'path': 'new.txt', 'index': '.', 'worktree': '?', 'kind': 'untracked'},
    ],
  },
  'git.log': (_) => {
    'commits': [
      {'sha': 'abc123', 'short': 'abc', 'subject': 'add the login form', 'author': 'me'},
    ],
  },
  'git.show': (_) => {
    'files': [
      {'status': 'M', 'path': 'lib/login.dart'},
    ],
  },
  'git.diff2': (_) => {'original': 'one\ntwo\n', 'modified': 'one\nthree\n'},
};

Future<void> pump(WidgetTester tester, Client client) async {
  AppStrings.current = 'es';
  await tester.pumpWidget(
    MaterialApp(
      home: Scaffold(body: WorktreesTab(client: client)),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  group('models', () {
    test('the main checkout comes first and bare entries are left out', () {
      final parsed = Worktrees.parse({
        'base': 'main',
        'worktrees': [
          ...worktrees()['worktrees'] as List,
          {'path': '/x.git', 'bare': true},
        ],
      });
      expect(parsed.items.map((w) => w.branch), ['main', 'ygg/login', 'manual']);
    });

    test('only worktrees inside the project can be opened, the main checkout always', () {
      const repo = GitRepo('.', 'app');
      String? param(String path, {bool main = false}) =>
          repoParamFor(Worktree(path: path, main: main), repo, '/work/app');
      expect(param('/work/app/.yggdrasil/worktrees/a'), '/work/app/.yggdrasil/worktrees/a');
      expect(param('/work/app-other'), isNull); // a sibling folder is not inside
      expect(param('/elsewhere'), isNull);
      expect(param('/work', main: true), '.'); // a project opened on a subfolder of the repository
      expect(repoParamFor(const Worktree(path: r'C:\w\app\.yggdrasil\worktrees\a'), repo, r'C:\w\app'), isNotNull);
    });

    test('change types from status and from a commit', () {
      ChangeType status(String kind, String index, String tree) =>
          FileChange.fromStatus({'path': 'f', 'kind': kind, 'index': index, 'worktree': tree}).type;
      expect(status('untracked', '.', '?'), ChangeType.added);
      expect(status('changed', '.', 'D'), ChangeType.deleted);
      expect(status('changed', 'A', '.'), ChangeType.added);
      expect(status('unmerged', 'U', 'U'), ChangeType.conflict);
      expect(FileChange.fromCommit({'status': 'R', 'path': 'b', 'origPath': 'a'}).type, ChangeType.renamed);
    });
  });

  testWidgets('lists the worktrees with their state, the one outside the project marked', (tester) async {
    await pump(tester, Client(readHandlers()));
    expect(find.text('ygg/login'), findsOneWidget);
    expect(find.text('cambios: 3 · commits por delante: 2'), findsOneWidget);
    expect(find.text('agente'), findsOneWidget);
    expect(find.text('principal · sin cambios'), findsOneWidget);
    expect(find.text(AppStrings.t('worktrees.outside')), findsOneWidget);
  });

  testWidgets('from a worktree to a file diff, reading only', (tester) async {
    final client = Client(readHandlers());
    await pump(tester, client);
    await tester.tap(find.text('ygg/login'));
    await tester.pumpAndSettle();
    expect(find.text('lib/login.dart'), findsOneWidget);
    expect(find.text('add the login form'), findsOneWidget);
    final log = client.sent.firstWhere((c) => c.$1 == 'git.log').$2;
    expect(log['ref'], 'main..HEAD');
    expect(log['repo'], '/work/app/.yggdrasil/worktrees/login');

    await tester.tap(find.text('lib/login.dart'));
    await tester.pumpAndSettle();
    expect(find.text('two'), findsOneWidget);
    expect(find.text('three'), findsOneWidget);
    expect(client.sent.firstWhere((c) => c.$1 == 'git.diff2').$2['mode'], 'head');

    const reads = {'git.repos', 'git.worktrees', 'git.status2', 'git.log', 'git.show', 'git.diff2'};
    expect(client.calls.toSet().difference(reads), isEmpty);
  });

  testWidgets('a commit shows its files and its diff', (tester) async {
    final client = Client(readHandlers());
    await pump(tester, client);
    await tester.tap(find.text('ygg/login'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('add the login form'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('lib/login.dart'));
    await tester.pumpAndSettle();
    final diff = client.sent.lastWhere((c) => c.$1 == 'git.diff2').$2;
    expect(diff['mode'], 'commit');
    expect(diff['sha'], 'abc123');
  });

  testWidgets('without trust it says what it grants, asks, and loads once trusted', (tester) async {
    var trusted = false;
    final client = Client({
      ...readHandlers(),
      'git.repos': (_) => trusted ? repos() : throw untrusted,
      'fs.list': (_) {
        trusted = true;
        return {'entries': []};
      },
    });
    await pump(tester, client);
    expect(find.text(AppStrings.t('worktrees.trustGrants')), findsOneWidget);
    expect(client.calls, isNot(contains('fs.list'))); // nothing is asked until the button
    await tester.tap(find.text(AppStrings.t('worktrees.trustAsk')));
    await tester.pumpAndSettle();
    expect(find.text('ygg/login'), findsOneWidget);
    // The computer shows why the phone is asking and what the box grants (it cuts a summary at 140).
    final asked = client.sent.firstWhere((c) => c.$1 == 'fs.list').$2['text'] as String;
    expect(asked, AppStrings.t('worktrees.trustReason'));
    for (final locale in ['es', 'en']) {
      AppStrings.current = locale;
      expect(AppStrings.t('worktrees.trustReason').length, lessThan(140));
    }
    AppStrings.current = 'es';
  });

  testWidgets('approved without the trust box, or denied: it says so and stays', (tester) async {
    final client = Client({
      'git.repos': (_) => throw untrusted,
      'fs.list': (_) => {'entries': []},
    });
    await pump(tester, client);
    await tester.tap(find.text(AppStrings.t('worktrees.trustAsk')));
    await tester.pumpAndSettle();
    expect(find.text(AppStrings.t('worktrees.trustNotChecked')), findsOneWidget);

    client.handlers['fs.list'] = (_) => throw const {'message': 'fs.list: denied by user'};
    await tester.tap(find.text(AppStrings.t('worktrees.trustAsk')));
    await tester.pumpAndSettle();
    expect(find.text('fs.list: denied by user'), findsOneWidget);
  });

  testWidgets('binary and very large files have their own message', (tester) async {
    for (final (answer, key) in [
      ({'binary': true, 'original': '', 'modified': ''}, 'worktrees.binary'),
      ({'tooLarge': true, 'original': '', 'modified': ''}, 'worktrees.tooLarge'),
      ({'original': 'x' * 200001, 'modified': ''}, 'worktrees.tooLarge'),
    ]) {
      final client = Client({...readHandlers(), 'git.diff2': (_) => answer});
      await tester.pumpWidget(const SizedBox());
      await pump(tester, client);
      await tester.tap(find.text('ygg/login'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('new.txt'));
      await tester.pumpAndSettle();
      expect(find.text(AppStrings.t(key)), findsOneWidget, reason: key);
    }
  });

  testWidgets('a project that is not open says so', (tester) async {
    AppStrings.current = 'es';
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: WorktreesTab(client: null))));
    expect(find.text(AppStrings.t('projects.notOpenOnComputer')), findsOneWidget);
  });
}
