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

  /// Whether the index already holds this change (what a commit would take).
  final bool staged;

  /// A file git does not track yet: discarding it deletes it.
  final bool untracked;
  const FileChange(this.path, this.type, {this.origPath, this.staged = false, this.untracked = false});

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
    final staged = kind != 'untracked' && kind != 'unmerged' && index.isNotEmpty && index != '.';
    return FileChange(
      _str(m['path']),
      type,
      origPath: m['origPath']?.toString(),
      staged: staged,
      untracked: kind == 'untracked',
    );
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

/// The gateway's answer to a phone that has trust but no key of its own, when it tries to change a repository.
bool needsOwnKeyError(Object? error) {
  final text = error is Map ? _str(error['message']) : _str(error);
  return text.contains("device's own key");
}

/// A git failure in words the phone's user can act on. Known causes get their own message (as a
/// l10n key); anything else is the gateway's text without its `git.xxx:` prefix, cut short.
({String? key, String text}) gitFailure(Object? error) {
  final raw = (error is Map ? _str(error['message'] ?? error) : _str(error)).trim();
  final text = raw.replaceFirst(RegExp(r'^(git|terminals)\.\w+:\s*'), '');
  final lower = text.toLowerCase();
  if (lower.startsWith('unknown method')) return (key: 'worktrees.err.oldDesktop', text: text);
  if (lower.contains('claude session')) return (key: 'worktrees.err.agentRunning', text: text);
  if (lower.contains('worktree is locked')) return (key: 'worktrees.err.locked', text: text);
  if (lower.contains('has uncommitted changes')) return (key: 'worktrees.err.dirty', text: text);
  if (lower.contains('would be overwritten by merge')) return (key: 'worktrees.err.mergeOverwrite', text: text);
  if (lower.contains('does not appear to be a git repository') || lower.contains('no such remote')) {
    return (key: 'worktrees.err.noRemote', text: text);
  }
  if (lower.contains('authentication failed') ||
      lower.contains('could not read username') ||
      lower.contains('permission denied') ||
      lower.contains('terminal prompts disabled')) {
    return (key: 'worktrees.err.noAccess', text: text);
  }
  if (lower.contains('non-fast-forward') || lower.contains('[rejected]') || lower.contains('fetch first')) {
    return (key: 'worktrees.err.rejected', text: text);
  }
  if (lower.contains('nothing to commit') || lower.contains('nothing added to commit')) {
    return (key: 'worktrees.err.nothing', text: text);
  }
  if (lower.contains('invalid worktree name')) return (key: 'worktrees.err.badName', text: text);
  if (lower.contains('already exists') || lower.contains('already used')) {
    return (key: 'worktrees.err.exists', text: text);
  }
  if (lower.contains('could not resolve to a repository') || lower.contains('gh auth login')) {
    return (key: 'worktrees.err.ghAccess', text: text);
  }
  final lines = text.split('\n').where((l) => l.trim().isNotEmpty).take(4).join('\n');
  return (key: null, text: lines.length > 280 ? '${lines.substring(0, 280)}…' : lines);
}

/// Free text as a worktree name, with the desktop's rules (packages/git-worktrees); "" when nothing usable is left.
String worktreeSlug(String text) {
  const accents = {'á': 'a', 'é': 'e', 'í': 'i', 'ó': 'o', 'ú': 'u', 'ü': 'u', 'ñ': 'n'};
  var slug = text.toLowerCase().split('').map((c) => accents[c] ?? c).join();
  slug = slug
      .replaceAll(RegExp(r'[^a-z0-9._-]+'), '-')
      .replaceAll(RegExp(r'\.{2,}'), '.')
      .replaceAll(RegExp(r'^[^a-z0-9]+|[^a-z0-9]+$'), '');
  if (slug.length > 48) slug = slug.substring(0, 48);
  return slug.endsWith('.lock') ? slug.substring(0, slug.length - 5) : slug;
}

/// The local branches of `git.branches`.
List<String> localBranches(Object? res) => [
  for (final b in _list(_map(res)['branches']))
    if (_map(b)['remote'] != true) _str(_map(b)['name']),
];

/// The same proposal as the desktop: a lone commit's subject, else the branch name made readable.
String defaultPrTitle(String branch, List<String> subjects) {
  if (subjects.length == 1) return subjects.first;
  final words = branch
      .replaceFirst(RegExp(r'^ygg/'), '')
      .replaceFirst(RegExp(r'^worktree-'), '')
      .replaceAll(RegExp(r'[-_]+'), ' ')
      .trim();
  return words.isEmpty ? branch : '${words[0].toUpperCase()}${words.substring(1)}';
}

String defaultPrBody(List<String> subjects) => subjects.map((s) => '- $s').join('\n');

/// What `git.pullRequest` answered: a new request, the one already open, or why there is none (with the
/// page to open one by hand, when the gateway could build it).
class PullRequestResult {
  final bool created;
  final String reason;
  final String? url, compareUrl;
  const PullRequestResult(this.created, this.reason, this.url, this.compareUrl);

  static PullRequestResult parse(Object? res) {
    final m = _map(res);
    return PullRequestResult(
      m['created'] == true,
      _str(m['reason']),
      m['url']?.toString(),
      m['compareUrl']?.toString(),
    );
  }
}

/// A terminal of the computer, from `terminals.list`.
class PaneInfo {
  final String id, title, cwd;
  final String? command;
  final bool working;
  const PaneInfo({required this.id, required this.title, required this.cwd, this.command, this.working = false});

  static PaneInfo parse(Object? v) {
    final m = _map(v);
    return PaneInfo(
      id: _str(m['id']),
      title: _str(m['title']),
      cwd: _str(m['cwd']),
      command: m['command']?.toString(),
      working: m['working'] == true,
    );
  }

  /// The terminals running in [path] or any folder inside it: what deleting the worktree would pull away.
  static List<PaneInfo> runningUnder(Object? res, String path) {
    final root = _posix(path);
    return [
      for (final p in _list(_map(res)['panes']))
        if ('${_posix(_str(_map(p)['cwd']))}/'.startsWith('$root/')) PaneInfo.parse(p),
    ];
  }

  /// The terminals running in [path] itself.
  static List<PaneInfo> runningIn(Object? res, String path) => [
    for (final p in _list(_map(res)['panes']))
      if (_posix(_str(_map(p)['cwd'])) == _posix(path)) PaneInfo.parse(p),
  ];
}

String errorText(Object? error) => error is Map ? _str(error['message'] ?? error) : _str(error);
