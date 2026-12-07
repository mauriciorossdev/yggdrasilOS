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

    const reads = {'git.repos', 'git.worktrees', 'git.status2', 'git.log', 'git.show', 'git.diff2', 'terminals.list'};
    expect(client.calls.toSet().difference(reads), isEmpty);
  });

  group('changing the repository', () {
    /// A gateway whose index follows git.stage / git.unstage / git.commit.
    Client writableClient({Object? Function(Map<String, dynamic>)? onPush}) {
      final staged = <String>{};
      final handlers = readHandlers();
      handlers['git.status2'] = (_) => {
        'changes': [
          for (final path in ['lib/login.dart', 'new.txt'])
            {
              'path': path,
              'index': staged.contains(path) ? 'M' : '.',
              'worktree': staged.contains(path) ? '.' : 'M',
              'kind': 'changed',
            },
        ],
      };
      handlers['git.stage'] = (p) {
        staged.addAll((p['paths'] as List).cast<String>());
        return {'ok': true};
      };
      handlers['git.unstage'] = (p) {
        staged.removeAll((p['paths'] as List).cast<String>());
        return {'ok': true};
      };
      handlers['git.commit'] = (_) {
        staged.clear();
        return {'ok': true};
      };
      handlers['git.push'] = onPush ?? (_) => {'ok': true};
      return Client(handlers);
    }

    Future<void> open(WidgetTester tester, Client client) async {
      await pump(tester, client);
      await tester.tap(find.text('ygg/login'));
      await tester.pumpAndSettle();
    }

    testWidgets('ticking a file stages it, unticking unstages it, and nothing commits until asked', (tester) async {
      final client = writableClient();
      await open(tester, client);
      FilledButton commit() => tester.widget<FilledButton>(find.widgetWithText(FilledButton, 'Commit'));
      expect(commit().onPressed, isNull);

      await tester.tap(find.byType(Checkbox).first);
      await tester.pumpAndSettle();
      final stage = client.sent.firstWhere((c) => c.$1 == 'git.stage').$2;
      expect(stage['paths'], ['lib/login.dart']);
      expect(stage['repo'], '/work/app/.yggdrasil/worktrees/login');
      expect(commit().onPressed, isNotNull);
      expect(client.calls, isNot(contains('git.commit')));

      await tester.tap(find.byType(Checkbox).first);
      await tester.pumpAndSettle();
      expect(client.calls, contains('git.unstage'));
      expect(commit().onPressed, isNull);
    });

    testWidgets('a commit sends the message, and an empty one sends nothing', (tester) async {
      final client = writableClient();
      await open(tester, client);
      await tester.tap(find.byType(Checkbox).first);
      await tester.pumpAndSettle();

      await tester.tap(find.widgetWithText(FilledButton, 'Commit'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(TextButton, 'Commit'));
      await tester.pumpAndSettle();
      expect(client.calls, isNot(contains('git.commit')));

      await tester.tap(find.widgetWithText(FilledButton, 'Commit'));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'add the form');
      await tester.tap(find.widgetWithText(TextButton, 'Commit'));
      await tester.pumpAndSettle();
      expect(client.sent.firstWhere((c) => c.$1 == 'git.commit').$2['message'], 'add the form');
      expect(find.text(AppStrings.t('worktrees.commitDone')), findsOneWidget);
    });

    testWidgets('push sends the branch, never force', (tester) async {
      final client = writableClient();
      await open(tester, client);
      await tester.tap(find.text(AppStrings.t('worktrees.push')));
      await tester.pumpAndSettle();
      final push = client.sent.firstWhere((c) => c.$1 == 'git.push').$2;
      expect(push['branch'], 'ygg/login');
      expect(push.containsKey('force'), isFalse);
    });

    testWidgets('a phone with no key of its own is told how to get one', (tester) async {
      final client = writableClient();
      final handlers = readHandlers();
      handlers['git.stage'] = (_) =>
          throw {'message': "git.stage: changing a repository needs this device's own key (pair it in the app first)"};
      final refused = Client(handlers);
      await open(tester, refused);
      await tester.tap(find.byType(Checkbox).first);
      await tester.pumpAndSettle();
      expect(find.text(AppStrings.t('worktrees.needsOwnKey')), findsOneWidget);
      expect(client.calls, isNot(contains('git.stage')));
    });

    testWidgets('a push with nowhere to go says so in plain words, and stays long enough to read', (tester) async {
      final client = writableClient(
        onPush: (_) => throw {
          'message': "git.push: fatal: 'origin' does not appear to be a git repository\nfatal: Could not read",
        },
      );
      await open(tester, client);
      await tester.tap(find.text(AppStrings.t('worktrees.push')));
      await tester.pump();
      await tester.pump(const Duration(seconds: 1));
      expect(find.text(AppStrings.t('worktrees.err.noRemote')), findsOneWidget);
      expect(find.textContaining('git.push:'), findsNothing);
      await tester.pump(const Duration(seconds: 8));
      expect(find.text(AppStrings.t('worktrees.err.noRemote')), findsOneWidget); // still there after 8 s
    });

    test('git failures: known causes get a message, the rest loses its prefix and is cut', () {
      expect(gitFailure({'message': 'git.push: fatal: Authentication failed for x'}).key, 'worktrees.err.noAccess');
      expect(gitFailure({'message': 'git.push: ! [rejected] a -> a (non-fast-forward)'}).key, 'worktrees.err.rejected');
      expect(gitFailure({'message': 'git.commit: nothing to commit, working tree clean'}).key, 'worktrees.err.nothing');
      final other = gitFailure({'message': 'git.commit: ${'x' * 400}'});
      expect(other.key, isNull);
      expect(other.text.length, lessThanOrEqualTo(281));
      expect(other.text, isNot(startsWith('git.')));
    });

    test('the own-key refusal is told apart from missing trust', () {
      expect(
        needsOwnKeyError({'message': "git.commit: changing a repository needs this device's own key (x)"}),
        isTrue,
      );
      expect(needsOwnKeyError({'message': 'git.commit: only available to the local app or a trusted device'}), isFalse);
      expect(isUntrustedError({'message': "needs this device's own key"}), isFalse);
    });

    test('staged comes from the index letter, not for untracked or conflicts', () {
      FileChange c(String kind, String index) =>
          FileChange.fromStatus({'path': 'f', 'kind': kind, 'index': index, 'worktree': '.'});
      expect(c('changed', 'M').staged, isTrue);
      expect(c('changed', '.').staged, isFalse);
      expect(c('untracked', '?').staged, isFalse);
      expect(c('unmerged', 'U').staged, isFalse);
    });
  });

  group('new worktree and pull request', () {
    Client client({Object? Function(Map<String, dynamic>)? onAdd, Object? Function(Map<String, dynamic>)? onPr}) {
      final handlers = readHandlers();
      handlers['git.branches'] = (_) => {
        'branches': [
          {'name': 'develop', 'remote': false},
          {'name': 'main', 'remote': false},
          {'name': 'origin/main', 'remote': true},
        ],
      };
      handlers['git.worktreeAdd'] = onAdd ?? (p) => {'path': '/work/app/.yggdrasil/worktrees/${p['name']}'};
      handlers['git.push'] = (_) => {'ok': true};
      handlers['git.pullRequest'] = onPr ?? (_) => {'created': true, 'url': 'https://github.com/a/b/pull/7'};
      return Client(handlers);
    }

    testWidgets('creates from the name and the base branch, which defaults to the main one', (tester) async {
      final c = client();
      await pump(tester, c);
      await tester.tap(find.text(AppStrings.t('worktrees.new')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'Arregla el Login!');
      await tester.pump();
      expect(find.text('Rama: ygg/arregla-el-login'), findsOneWidget);
      await tester.tap(find.text(AppStrings.t('worktrees.create')));
      await tester.pumpAndSettle();
      final add = c.sent.firstWhere((s) => s.$1 == 'git.worktreeAdd').$2;
      expect(add, {'repo': '.', 'name': 'arregla-el-login', 'base': 'main'});
    });

    testWidgets('a name already taken says so, and cancelling creates nothing', (tester) async {
      final c = client(onAdd: (_) => throw {'message': 'git.worktreeAdd: branch ygg/x already exists'});
      await pump(tester, c);
      await tester.tap(find.text(AppStrings.t('worktrees.new')));
      await tester.pumpAndSettle();
      await tester.tap(find.text(AppStrings.t('worktrees.cancel')));
      await tester.pumpAndSettle();
      expect(c.calls, isNot(contains('git.worktreeAdd')));
      await tester.tap(find.text(AppStrings.t('worktrees.new')));
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextField), 'x');
      await tester.pump();
      await tester.tap(find.text(AppStrings.t('worktrees.create')));
      await tester.pumpAndSettle();
      expect(find.text(AppStrings.t('worktrees.err.exists')), findsOneWidget);
    });

    Future<void> openPr(WidgetTester tester, Client c) async {
      await pump(tester, c);
      await tester.tap(find.text('ygg/login'));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(OutlinedButton, AppStrings.t('worktrees.pr')));
      await tester.pumpAndSettle();
    }

    testWidgets('a pull request pushes first, then asks with the proposed title, and shows the link', (tester) async {
      final c = client();
      await openPr(tester, c);
      expect(find.text('ygg/login → main'), findsOneWidget);
      expect(c.calls, isNot(contains('git.push'))); // nothing until confirmed
      await tester.tap(find.text(AppStrings.t('worktrees.prCreate')));
      await tester.pumpAndSettle();
      expect(c.calls.indexOf('git.push'), lessThan(c.calls.indexOf('git.pullRequest')));
      final pr = c.sent.firstWhere((s) => s.$1 == 'git.pullRequest').$2;
      expect(pr['title'], 'add the login form');
      expect(pr['body'], '- add the login form');
      expect(pr['base'], 'main');
      expect(c.sent.firstWhere((s) => s.$1 == 'git.push').$2.containsKey('force'), isFalse);
      expect(find.text(AppStrings.t('worktrees.prDone')), findsOneWidget);
      expect(find.text('https://github.com/a/b/pull/7'), findsOneWidget);
    });

    testWidgets('without gh it offers the compare page; without access it says whose account', (tester) async {
      await openPr(
        tester,
        client(onPr: (_) => {'created': false, 'reason': 'gh-missing', 'compareUrl': 'https://x/compare'}),
      );
      await tester.tap(find.text(AppStrings.t('worktrees.prCreate')));
      await tester.pumpAndSettle();
      expect(find.text(AppStrings.t('worktrees.prNoGh')), findsOneWidget);
      expect(find.text('https://x/compare'), findsOneWidget);
      expect(
        gitFailure({'message': 'git.pullRequest: GraphQL: Could not resolve to a Repository'}).key,
        'worktrees.err.ghAccess',
      );
    });

    test('names and titles follow the desktop rules', () {
      expect(worktreeSlug('  Año nuevo: v2.. '), 'ano-nuevo-v2');
      expect(worktreeSlug('***'), '');
      expect(worktreeSlug('a' * 80).length, 48);
      expect(defaultPrTitle('ygg/login-fix', ['one', 'two']), 'Login fix');
      expect(defaultPrBody(['one', 'two']), '- one\n- two');
    });
  });

  group('terminals in a worktree', () {
    Client client({Object? Function(Map<String, dynamic>)? onCreate}) {
      final handlers = readHandlers();
      handlers['terminals.list'] = (_) => {
        'panes': [
          {'id': 'p1', 'title': 'agent here', 'cwd': '/work/app/.yggdrasil/worktrees/login', 'command': 'claude'},
          {'id': 'p2', 'title': 'elsewhere', 'cwd': '/work/app'},
        ],
      };
      handlers['terminals.create'] = onCreate ?? (_) => {'id': 'p3', 'title': 'login', 'cwd': '/x'};
      return Client(handlers);
    }

    Future<void> openWorktree(WidgetTester tester, Client c) async {
      await pump(tester, c);
      await tester.tap(find.text('ygg/login'));
      await tester.pumpAndSettle();
    }

    testWidgets('lists only the terminals running in this folder', (tester) async {
      await openWorktree(tester, client());
      await tester.scrollUntilVisible(find.text('agent here'), 100, scrollable: find.byType(Scrollable).last);
      expect(find.text('agent here'), findsOneWidget);
      expect(find.text('elsewhere'), findsNothing);
    });

    testWidgets('opening asks which agent and sends only the worktree and the choice', (tester) async {
      final c = client(onCreate: (_) => throw {'message': 'terminals.create: not a worktree'});
      await openWorktree(tester, c);
      final button = find.text(AppStrings.t('worktrees.openTerminal'));
      await tester.scrollUntilVisible(button, 100, scrollable: find.byType(Scrollable).last);
      await tester.ensureVisible(button);
      await tester.pumpAndSettle();
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(c.calls, isNot(contains('terminals.create'))); // nothing until an agent is picked
      await tester.tap(find.text(AppStrings.t('worktrees.agentClaude')));
      await tester.pumpAndSettle();
      expect(c.sent.firstWhere((s) => s.$1 == 'terminals.create').$2, {
        'repo': '/work/app/.yggdrasil/worktrees/login',
        'agent': 'claude',
      });
    });

    test('an older computer and a missing key are said in plain words', () {
      expect(gitFailure({'message': 'Unknown method: terminals.create'}).key, 'worktrees.err.oldDesktop');
      expect(needsOwnKeyError({'message': "terminals.create: opening a terminal needs this device's own key"}), isTrue);
    });
  });

  group('discard, merge and delete', () {
    const wt = '/work/app/.yggdrasil/worktrees/login';

    Client client({
      List<Map<String, dynamic>>? changes,
      List<Map<String, dynamic>> panes = const [],
      bool conflicts = false,
      List<Map<String, dynamic>> mainChanges = const [],
      bool agent = false,
    }) {
      var current =
          changes ??
          [
            {'path': 'lib/login.dart', 'index': 'M', 'worktree': '.', 'kind': 'changed'},
            {'path': 'new.txt', 'index': '.', 'worktree': '?', 'kind': 'untracked'},
          ];
      final handlers = readHandlers();
      handlers['git.status2'] = (p) => {'changes': p['repo'] == wt ? current : mainChanges};
      handlers['git.unstage'] = (_) {
        current = [
          for (final c in current)
            {
              ...c,
              if (c['kind'] == 'changed') ...{'index': '.', 'worktree': 'M'},
            },
        ];
        return {'ok': true};
      };
      handlers['terminals.list'] = (_) => {'panes': panes};
      handlers['git.worktrees'] = (_) {
        final list = worktrees();
        if (!agent) (list['worktrees'] as List).first.remove('claudeSession');
        return list;
      };
      handlers['git.discard'] = (_) => {'ok': true};
      handlers['git.merge'] = (p) => {'ok': !conflicts, 'conflicts': conflicts && p['abort'] != true};
      handlers['git.worktreeRemove'] = (_) => {'ok': true, 'branchDeleted': false};
      handlers['git.branchDelete'] = (_) => {'ok': true};
      return Client(handlers);
    }

    Iterable<Map<String, dynamic>> sent(Client c, String method) =>
        c.sent.where((s) => s.$1 == method).map((s) => s.$2);

    Future<void> openWorktree(WidgetTester tester, Client c) async {
      await pump(tester, c);
      await tester.tap(find.text('ygg/login'));
      await tester.pumpAndSettle();
    }

    Future<void> press(WidgetTester tester, String text) async {
      final target = find.text(text);
      if (target.evaluate().isEmpty) {
        await tester.scrollUntilVisible(target, 100, scrollable: find.byType(Scrollable).last);
      }
      await tester.ensureVisible(target.last);
      await tester.pumpAndSettle();
      await tester.tap(target.last);
      await tester.pumpAndSettle();
    }

    testWidgets('discard asks first, then takes staged changes out before dropping them', (tester) async {
      final c = client();
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.discardAll'));
      await press(tester, AppStrings.t('worktrees.cancel'));
      expect(sent(c, 'git.discard'), isEmpty);
      expect(sent(c, 'git.unstage'), isEmpty);

      await press(tester, AppStrings.t('worktrees.discardAll'));
      await press(tester, AppStrings.t('worktrees.discard'));
      expect(sent(c, 'git.unstage').single['paths'], ['lib/login.dart']);
      expect(sent(c, 'git.discard').single, {
        'repo': wt,
        'tracked': ['lib/login.dart'],
        'untracked': ['new.txt'],
      });
    });

    testWidgets('a merge with conflicts is undone on the main checkout', (tester) async {
      final c = client(conflicts: true);
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.merge'));
      expect(sent(c, 'git.merge'), isEmpty);
      await press(tester, AppStrings.t('worktrees.merge'));
      expect(sent(c, 'git.merge').toList(), [
        {'repo': '.', 'branch': 'ygg/login'},
        {'repo': '.', 'abort': true},
      ]);
    });

    testWidgets('a new file that was staged is announced as deleted', (tester) async {
      final c = client(
        changes: [
          {'path': 'added.txt', 'index': 'A', 'worktree': '.', 'kind': 'changed'},
        ],
      );
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.discardAll'));
      expect(find.textContaining('added.txt (${AppStrings.t('worktrees.willDelete')})'), findsOneWidget);
    });

    testWidgets('no merge while the main checkout has uncommitted work', (tester) async {
      final c = client(
        mainChanges: [
          {'path': 'README.md', 'index': '.', 'worktree': 'M', 'kind': 'changed'},
        ],
      );
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.merge'));
      expect(find.text(AppStrings.t('worktrees.mergeTitle').replaceAll('{base}', 'main')), findsNothing);
      expect(sent(c, 'git.merge'), isEmpty);
    });

    testWidgets('a worktree with a terminal inside is not deleted', (tester) async {
      final c = client(
        panes: [
          {'id': 'p1', 'title': 't', 'cwd': '$wt/lib'},
        ],
      );
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.delete'));
      expect(find.text(AppStrings.t('worktrees.deleteConfirm')), findsNothing);
      expect(sent(c, 'git.worktreeRemove'), isEmpty);
    });

    testWidgets('a worktree with an agent working is not deleted', (tester) async {
      final c = client(agent: true);
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.delete'));
      expect(find.text(AppStrings.t('worktrees.deleteConfirm')), findsNothing);
      expect(sent(c, 'git.worktreeRemove'), isEmpty);
    });

    testWidgets('losing work needs a second yes', (tester) async {
      final c = client();
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.delete'));
      await press(tester, '${AppStrings.t('worktrees.deleteBranch')} ygg/login');
      await press(tester, AppStrings.t('worktrees.deleteConfirm'));
      expect(find.text(AppStrings.t('worktrees.loseTitle')), findsOneWidget);
      await press(tester, AppStrings.t('worktrees.cancel'));
      expect(sent(c, 'git.worktreeRemove'), isEmpty);

      await press(tester, AppStrings.t('worktrees.delete'));
      await press(tester, '${AppStrings.t('worktrees.deleteBranch')} ygg/login');
      await press(tester, AppStrings.t('worktrees.deleteConfirm'));
      await press(tester, AppStrings.t('worktrees.deleteAnyway'));
      expect(sent(c, 'git.worktreeRemove').single, {'repo': '.', 'path': wt, 'force': true, 'deleteBranch': false});
      expect(sent(c, 'git.branchDelete').single, {'repo': '.', 'branch': 'ygg/login', 'force': true});
    });

    testWidgets('a clean worktree that keeps its branch is removed without force', (tester) async {
      final c = client(changes: []);
      await openWorktree(tester, c);
      await press(tester, AppStrings.t('worktrees.delete'));
      await press(tester, AppStrings.t('worktrees.deleteConfirm'));
      expect(sent(c, 'git.worktreeRemove').single, {'repo': '.', 'path': wt, 'force': false, 'deleteBranch': false});
      expect(sent(c, 'git.branchDelete'), isEmpty);
    });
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
