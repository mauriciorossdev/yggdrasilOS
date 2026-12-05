// What the gateway's read-only git methods answer (packages/gateway/src/git-methods.ts). Pure Dart.

Map<String, dynamic> _map(Object? v) => v is Map ? v.cast<String, dynamic>() : const {};
List<dynamic> _list(Object? v) => v is List ? v : const [];
String _str(Object? v) => v?.toString() ?? '';
int _int(Object? v) => v is num ? v.toInt() : 0;

class GitRepo {
  /// Relative to the project root ("" or "." for the root itself); what the other calls take as `repo`.
  final String path;
  final String name;
  const GitRepo(this.path, this.name);
}

class GitRepos {
  final String workspaceRoot;
  final List<GitRepo> repos;
  const GitRepos(this.workspaceRoot, this.repos);

  static GitRepos parse(Object? res) {
    final m = _map(res);
    return GitRepos(_str(m['workspaceRoot']), [
      for (final r in _list(m['repos'])) GitRepo(_str(_map(r)['path']), _str(_map(r)['name'])),
    ]);
  }
}

class Worktree {
  final String path;
  final String? branch;
  final bool main, detached, locked, missing, agentRunning;
  final int changes, ahead;
  const Worktree({
    required this.path,
    this.branch,
    this.main = false,
    this.detached = false,
    this.locked = false,
    this.missing = false,
    this.agentRunning = false,
    this.changes = 0,
    this.ahead = 0,
  });

  factory Worktree.parse(Object? v) {
    final m = _map(v);
    return Worktree(
      path: _str(m['path']),
      branch: m['branch']?.toString(),
      main: m['main'] == true,
      detached: m['detached'] == true,
      locked: m['locked'] == true,
      missing: m['missing'] == true || m['prunable'] == true,
      agentRunning: _map(m['claudeSession'])['alive'] == true,
      changes: _int(m['changes']),
      ahead: _int(m['ahead']),
    );
  }
}

class Worktrees {
  /// The main checkout's branch, which `ahead` counts against.
  final String? base;
  final List<Worktree> items;
  const Worktrees(this.base, this.items);

  static Worktrees parse(Object? res) {
    final m = _map(res);
    final items = [
      for (final w in _list(m['worktrees']))
        if (_map(w)['bare'] != true) Worktree.parse(w),
    ];
    // The main checkout first, the rest in git's order.
    return Worktrees(m['base']?.toString(), [...items.where((w) => w.main), ...items.where((w) => !w.main)]);
  }
}

String _posix(String p) => p.replaceAll('\\', '/').replaceAll(RegExp(r'/+$'), '');

/// What to send as `repo` to read inside [worktree], or null when the gateway would refuse it: a worktree
/// outside the project folder. The main checkout is the repository itself.
String? repoParamFor(Worktree worktree, GitRepo repo, String workspaceRoot) {
  if (worktree.main) return repo.path;
  final root = _posix(workspaceRoot), path = _posix(worktree.path);
  return root.isNotEmpty && path.startsWith('$root/') ? worktree.path : null;
}

enum ChangeType { added, modified, deleted, renamed, conflict }

class FileChange {
  final String path;
  final String? origPath;
  final ChangeType type;
  const FileChange(this.path, this.type, {this.origPath});

  /// One entry of `git.status2`: index and worktree letters, "." for unchanged.
  factory FileChange.fromStatus(Object? v) {
    final m = _map(v);
    final kind = _str(m['kind']), index = _str(m['index']), tree = _str(m['worktree']);
    final type = switch (kind) {
      'untracked' => ChangeType.added,
      'unmerged' => ChangeType.conflict,
      'renamed' => ChangeType.renamed,
      _ => index == 'D' || tree == 'D' ? ChangeType.deleted : (index == 'A' ? ChangeType.added : ChangeType.modified),
    };
    return FileChange(_str(m['path']), type, origPath: m['origPath']?.toString());
  }

  /// One entry of `git.show`: name-status letters.
  factory FileChange.fromCommit(Object? v) {
    final m = _map(v);
    final type = switch (_str(m['status'])) {
      'A' || 'C' => ChangeType.added,
      'D' => ChangeType.deleted,
      'R' => ChangeType.renamed,
      'U' => ChangeType.conflict,
      _ => ChangeType.modified,
    };
    return FileChange(_str(m['path']), type, origPath: m['origPath']?.toString());
  }

  static List<FileChange> ofStatus(Object? res) => [
    for (final c in _list(_map(res)['changes'])) FileChange.fromStatus(c),
  ];
  static List<FileChange> ofCommit(Object? res) => [
    for (final f in _list(_map(res)['files'])) FileChange.fromCommit(f),
  ];
}

class Commit {
  final String sha, short, subject, author;
  const Commit(this.sha, this.short, this.subject, this.author);

  static List<Commit> ofLog(Object? res) => [
    for (final c in _list(_map(res)['commits']))
      Commit(_str(_map(c)['sha']), _str(_map(c)['short']), _str(_map(c)['subject']), _str(_map(c)['author'])),
  ];
}

/// The gateway's answer to a phone that has not been marked as trusted for this project.
bool isUntrustedError(Object? error) {
  final text = error is Map ? _str(error['message']) : _str(error);
  return text.contains('trusted device');
}

String errorText(Object? error) => error is Map ? _str(error['message'] ?? error) : _str(error);
