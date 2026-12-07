import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';

import '../l10n/app_strings.dart';
import '../projects/terminal_view_screen.dart';
import '../services/yggdrasil_client.dart';
import '../theme/ygg_theme.dart';
import '../ui/ui.dart';
import 'diff_screen.dart';
import 'worktree_models.dart';
import 'write_dialogs.dart';

/// One worktree: what is not committed yet, and (for a linked worktree) the commits it has over the base.
class WorktreeScreen extends StatefulWidget {
  final YggdrasilClient client;
  final Worktree worktree;

  /// What the git calls take as `repo` to read inside this worktree.
  final String repo;

  /// The same for the main checkout, where merging and deleting a worktree happen.
  final String mainRepo;
  final String? base;

  const WorktreeScreen({
    super.key,
    required this.client,
    required this.worktree,
    required this.repo,
    required this.mainRepo,
    this.base,
  });

  @override
  State<WorktreeScreen> createState() => _WorktreeScreenState();
}

class _WorktreeScreenState extends State<WorktreeScreen> {
  List<FileChange> _changes = const [];
  List<Commit> _commits = const [];
  List<PaneInfo> _panes = const [];
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load({bool quiet = false}) async {
    setState(() {
      _loading = !quiet;
      _error = null;
    });
    try {
      final status = await widget.client.call('git.status2', {'repo': widget.repo});
      final base = widget.base;
      // Same range the desktop shows; the main checkout has no commits "of its own".
      final log = widget.worktree.main || base == null
          ? null
          : await widget.client.call('git.log', {'repo': widget.repo, 'ref': '$base..HEAD', 'limit': 100});
      // Only the desktop app has terminals; without them the rest of the screen still works.
      var panes = const <PaneInfo>[];
      try {
        panes = PaneInfo.runningIn(await widget.client.call('terminals.list', {}), widget.worktree.path);
      } catch (_) {}
      if (!mounted) return;
      setState(() {
        _panes = panes;
        _changes = FileChange.ofStatus(status);
        _commits = Commit.ofLog(log);
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = errorText(e);
        _loading = false;
      });
    }
  }

  /// Runs one change to the repository, then reloads. Returns whether it worked; the reason is shown if not.
  Future<bool> _run(String method, Map<String, dynamic> params, {String? done}) async {
    if (_busy) return false;
    setState(() => _busy = true);
    var ok = false;
    String? message = done;
    try {
      await widget.client.call(method, {'repo': widget.repo, ...params}, timeout: const Duration(minutes: 3));
      ok = true;
    } catch (e) {
      message = failureMessage(e);
    }
    if (!mounted) return ok;
    setState(() => _busy = false);
    if (message != null) showGitNotice(context, message, failed: !ok);
    await _load(quiet: true);
    return ok;
  }

  Future<void> _toggle(FileChange f) => _run(f.staged ? 'git.unstage' : 'git.stage', {
    'paths': [f.path],
  });

  Future<void> _commit() async {
    final staged = _changes.where((f) => f.staged).length;
    final message = await showDialog<String>(
      context: context,
      builder: (_) => _CommitDialog(staged: staged),
    );
    if (message == null || message.isEmpty) return;
    await _run('git.commit', {'message': message}, done: AppStrings.t('worktrees.commitDone'));
  }

  Future<void> _push() =>
      _run('git.push', {'branch': widget.worktree.branch}, done: AppStrings.t('worktrees.pushDone'));

  /// Pushes the branch, then opens the pull request into the base and shows where it ended up.
  Future<void> _pullRequest() async {
    final branch = widget.worktree.branch!, base = widget.base!;
    final subjects = [for (final c in _commits) c.subject];
    final text = await showDialog<(String, String)>(
      context: context,
      builder: (_) => PullRequestDialog(
        branch: branch,
        base: base,
        title: defaultPrTitle(branch, subjects),
        body: defaultPrBody(subjects),
      ),
    );
    if (text == null || _busy) return;
    setState(() => _busy = true);
    PullRequestResult? result;
    String? failure;
    try {
      const limit = Duration(minutes: 3);
      await widget.client.call('git.push', {'repo': widget.repo, 'branch': branch}, timeout: limit);
      result = PullRequestResult.parse(
        await widget.client.call('git.pullRequest', {
          'repo': widget.repo,
          'branch': branch,
          'base': base,
          'title': text.$1,
          'body': text.$2,
        }, timeout: limit),
      );
    } catch (e) {
      failure = failureMessage(e);
    }
    if (!mounted) return;
    setState(() => _busy = false);
    if (failure != null) {
      showGitNotice(context, failure, failed: true);
    } else {
      await _showPullRequest(result!);
    }
    if (mounted) await _load(quiet: true);
  }

  Future<void> _showPullRequest(PullRequestResult r) {
    final link = r.url ?? r.compareUrl;
    final key = r.created ? 'worktrees.prDone' : (r.reason == 'exists' ? 'worktrees.prExists' : 'worktrees.prNoGh');
    return showDialog<void>(
      context: context,
      builder: (context) => AlertDialog(
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(AppStrings.t(key)),
            if (link != null) ...[
              const SizedBox(height: 8),
              SelectableText(link, style: TextStyle(color: YggColors.textMuted, fontSize: 12)),
            ],
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: Text(AppStrings.t('worktrees.close'))),
          if (link != null)
            TextButton(
              onPressed: () => launchUrl(Uri.parse(link), mode: LaunchMode.externalApplication),
              child: Text(AppStrings.t('worktrees.prOpen')),
            ),
        ],
      ),
    );
  }

  /// Runs [work] with the buttons off; a failure is shown and gives null.
  Future<T?> _guarded<T>(Future<T> Function() work) async {
    if (_busy) return null;
    setState(() => _busy = true);
    T? result;
    String? failure;
    try {
      result = await work();
    } catch (e) {
      failure = failureMessage(e);
    }
    if (!mounted) return null;
    setState(() => _busy = false);
    if (failure != null) showGitNotice(context, failure, failed: true);
    return result;
  }

  /// Puts [files] back to the last commit, after saying what is lost. New files are deleted.
  Future<void> _discard(List<FileChange> files) async {
    final yes = await confirmDanger(
      context,
      title: AppStrings.t('worktrees.discardTitle'),
      lines: [
        // A new file is deleted whether or not it was staged; so is a rename's new name.
        for (final f in files.take(8))
          f.type == ChangeType.added || f.type == ChangeType.renamed
              ? '${f.path} (${AppStrings.t('worktrees.willDelete')})'
              : f.path,
        if (files.length > 8) '… +${files.length - 8}',
        '',
        AppStrings.t('worktrees.noUndo'),
      ],
      action: AppStrings.t('worktrees.discard'),
    );
    if (!yes) return;
    final paths = {
      for (final f in files) ...[f.path, ?f.origPath],
    };
    await _guarded(() async {
      final repo = widget.repo;
      // `git.discard` only goes back to the index, so staged changes leave it first.
      final staged = [
        for (final f in files)
          if (f.staged) ...[f.path, ?f.origPath],
      ];
      if (staged.isNotEmpty) await widget.client.call('git.unstage', {'repo': repo, 'paths': staged});
      final now = FileChange.ofStatus(
        await widget.client.call('git.status2', {'repo': repo}),
      ).where((f) => paths.contains(f.path));
      final tracked = [
        for (final f in now)
          if (!f.untracked) f.path,
      ];
      final untracked = [
        for (final f in now)
          if (f.untracked) f.path,
      ];
      if (tracked.isEmpty && untracked.isEmpty) return;
      await widget.client.call('git.discard', {'repo': repo, 'tracked': tracked, 'untracked': untracked});
    });
    if (mounted) await _load(quiet: true);
  }

  /// Merges this branch into the main checkout's. Conflicts are undone here; they are solved on the computer.
  Future<void> _merge() async {
    final branch = widget.worktree.branch!, mainRepo = widget.mainRepo;
    // Asked again now: the main checkout may have moved since the list was read.
    final state = await _guarded(() async {
      final base = Worktrees.parse(await widget.client.call('git.worktrees', {'repo': mainRepo})).base;
      final status = await widget.client.call('git.status2', {'repo': mainRepo});
      return (
        base: base,
        // Untracked files are left alone by an abort; changes to tracked ones may not survive it.
        changes: FileChange.ofStatus(status).where((f) => !f.untracked).length,
        merging: status is Map && status['merging'] == true,
      );
    });
    if (state == null || !mounted) return;
    final base = state.base;
    if (base == null || state.merging) {
      showGitNotice(context, AppStrings.t('worktrees.mergeBlocked'), failed: true);
      return;
    }
    if (state.changes > 0) {
      showGitNotice(
        context,
        AppStrings.t('worktrees.mergeMainDirty').replaceAll('{n}', '${state.changes}'),
        failed: true,
      );
      return;
    }
    final yes = await confirmDanger(
      context,
      title: AppStrings.t('worktrees.mergeTitle').replaceAll('{base}', base),
      lines: [
        '$branch → $base',
        if (_changes.isNotEmpty) AppStrings.t('worktrees.mergeLeftOut').replaceAll('{n}', '${_changes.length}'),
      ],
      action: AppStrings.t('worktrees.merge'),
    );
    if (!yes) return;
    final conflicts = await _guarded(() async {
      const limit = Duration(minutes: 3);
      final res = await widget.client.call('git.merge', {'repo': mainRepo, 'branch': branch}, timeout: limit);
      if (res is! Map || res['conflicts'] != true) return false;
      await widget.client.call('git.merge', {'repo': mainRepo, 'abort': true}, timeout: limit);
      return true;
    });
    if (conflicts == null || !mounted) return;
    showGitNotice(
      context,
      AppStrings.t(conflicts ? 'worktrees.mergeConflicts' : 'worktrees.mergeDone').replaceAll('{base}', base),
      failed: conflicts,
    );
    await _load(quiet: true);
  }

  /// Deletes this worktree, and its branch if asked. Anything that would be lost needs a second yes.
  Future<void> _delete() async {
    final worktree = widget.worktree, branch = widget.worktree.branch, mainRepo = widget.mainRepo;
    if (worktree.agentRunning) {
      showGitNotice(context, AppStrings.t('worktrees.err.agentRunning'), failed: true);
      return;
    }
    final state = await _guarded(() async {
      // The gateway does not look at terminals, so the folder is not pulled from under one here.
      final open = PaneInfo.runningUnder(await widget.client.call('terminals.list', {}), worktree.path);
      final changes = FileChange.ofStatus(await widget.client.call('git.status2', {'repo': widget.repo})).length;
      final base = widget.base;
      final commits = base == null
          ? 0
          : Commit.ofLog(
              await widget.client.call('git.log', {'repo': widget.repo, 'ref': '$base..HEAD', 'limit': 100}),
            ).length;
      return (open: open.length, changes: changes, commits: commits);
    });
    if (state == null || !mounted) return;
    if (state.open > 0) {
      showGitNotice(
        context,
        AppStrings.t('worktrees.deleteTerminals').replaceAll('{n}', '${state.open}'),
        failed: true,
      );
      return;
    }
    final deleteBranch = await showDialog<bool>(
      context: context,
      builder: (_) => DeleteWorktreeDialog(branch: branch),
    );
    if (deleteBranch == null || !mounted) return;
    final dirty = state.changes > 0;
    // Commits outside the base survive as long as a branch holds them.
    final unmerged = state.commits > 0;
    final losesCommits = unmerged && (deleteBranch || branch == null);
    if (dirty || losesCommits) {
      final yes = await confirmDanger(
        context,
        title: AppStrings.t('worktrees.loseTitle'),
        lines: [
          if (dirty) AppStrings.t('worktrees.loseChanges').replaceAll('{n}', '${state.changes}'),
          if (losesCommits) AppStrings.t('worktrees.loseCommits').replaceAll('{n}', '${state.commits}'),
          '',
          AppStrings.t('worktrees.noUndo'),
        ],
        action: AppStrings.t('worktrees.deleteAnyway'),
      );
      if (!yes || !mounted) return;
    }
    final branchProblem = await _guarded(() async {
      const limit = Duration(minutes: 3);
      final res = await widget.client.call('git.worktreeRemove', {
        'repo': mainRepo,
        'path': worktree.path,
        'force': dirty,
        'deleteBranch': deleteBranch && !unmerged,
      }, timeout: limit);
      // Removed from here on: what fails next is only the branch, and the screen has to close anyway.
      if (!deleteBranch || branch == null) return '';
      if (!unmerged) return res is Map ? (res['branchError']?.toString() ?? '') : '';
      try {
        await widget.client.call('git.branchDelete', {'repo': mainRepo, 'branch': branch, 'force': true});
        return '';
      } catch (e) {
        return failureMessage(e);
      }
    });
    if (branchProblem == null || !mounted) return;
    showGitNotice(
      context,
      branchProblem.isEmpty
          ? AppStrings.t('worktrees.deleteDone')
          : '${AppStrings.t('worktrees.deleteBranchKept')} $branchProblem',
      failed: branchProblem.isNotEmpty,
    );
    Navigator.pop(context);
  }

  Future<void> _showTerminal(PaneInfo pane) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            TerminalViewScreen(client: widget.client, paneId: pane.id, title: pane.title, harnessCommand: pane.command),
      ),
    );
    if (mounted) await _load(quiet: true);
  }

  /// Asks which agent, opens it in this worktree on the computer and shows it.
  Future<void> _openTerminal() async {
    final agent = await showDialog<String>(
      context: context,
      builder: (context) => SimpleDialog(
        title: Text(AppStrings.t('worktrees.openTerminal')),
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 0, 24, 8),
            child: Text(AppStrings.t('worktrees.terminalHint'), style: TextStyle(color: YggColors.textMuted)),
          ),
          SimpleDialogOption(
            onPressed: () => Navigator.pop(context, 'claude'),
            child: Text(AppStrings.t('worktrees.agentClaude')),
          ),
          SimpleDialogOption(
            onPressed: () => Navigator.pop(context, 'shell'),
            child: Text(AppStrings.t('worktrees.agentShell')),
          ),
        ],
      ),
    );
    if (agent == null || _busy) return;
    setState(() => _busy = true);
    PaneInfo? pane;
    String? failure;
    try {
      pane = PaneInfo.parse(await widget.client.call('terminals.create', {'repo': widget.repo, 'agent': agent}));
    } catch (e) {
      failure = failureMessage(e);
    }
    if (!mounted) return;
    setState(() => _busy = false);
    if (failure != null) {
      showGitNotice(context, failure, failed: true);
    } else {
      await _showTerminal(pane!);
    }
  }

  List<Widget> _terminals() => [
    const SizedBox(height: 20),
    YggSectionLabel(AppStrings.t('worktrees.terminals')),
    if (_panes.isEmpty) _empty('worktrees.noTerminals'),
    for (final p in _panes)
      ListTile(
        contentPadding: EdgeInsets.zero,
        leading: Icon(Icons.terminal, color: p.working ? YggColors.working : YggColors.textMuted),
        title: Text(p.title, style: TextStyle(color: YggColors.text, fontSize: 14)),
        subtitle: p.command == null
            ? null
            : Text(p.command!, style: TextStyle(color: YggColors.textMuted, fontSize: 12)),
        onTap: () => _showTerminal(p),
      ),
    Align(
      alignment: Alignment.centerLeft,
      child: TextButton.icon(
        onPressed: _busy ? null : _openTerminal,
        icon: const Icon(Icons.add, size: 18),
        label: Text(AppStrings.t('worktrees.openTerminal')),
      ),
    ),
  ];

  Widget _actions() => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Wrap(
      spacing: 12,
      runSpacing: 8,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        FilledButton(
          onPressed: _busy || !_changes.any((f) => f.staged) ? null : _commit,
          child: Text(AppStrings.t('worktrees.commit')),
        ),
        if (widget.worktree.branch != null)
          OutlinedButton(onPressed: _busy ? null : _push, child: Text(AppStrings.t('worktrees.push'))),
        if (!widget.worktree.main && widget.worktree.branch != null && widget.base != null && _commits.isNotEmpty)
          OutlinedButton(onPressed: _busy ? null : _pullRequest, child: Text(AppStrings.t('worktrees.pr'))),
        if (!widget.worktree.main && widget.worktree.branch != null && widget.base != null && _commits.isNotEmpty)
          OutlinedButton(onPressed: _busy ? null : _merge, child: Text(AppStrings.t('worktrees.merge'))),
        if (_busy) ...[
          SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2, color: YggColors.accent)),
        ],
      ],
    ),
  );

  void _openDiff(FileChange file, {String? sha}) {
    Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => DiffScreen(client: widget.client, repo: widget.repo, file: file, sha: sha),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return YggScreen(
      title: widget.worktree.branch ?? AppStrings.t('worktrees.detached'),
      body: _loading
          ? Center(child: CircularProgressIndicator(color: YggColors.accent))
          : _error != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  _error!,
                  textAlign: TextAlign.center,
                  style: TextStyle(color: YggColors.textFaint),
                ),
              ),
            )
          : RefreshIndicator(
              onRefresh: _load,
              color: YggColors.accent,
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  YggSectionLabel(AppStrings.t('worktrees.uncommitted')),
                  if (_changes.isEmpty) _empty('worktrees.clean'),
                  for (final f in _changes)
                    FileChangeRow(
                      file: f,
                      onTap: () => _openDiff(f),
                      onToggle: _busy || f.type == ChangeType.conflict ? null : () => _toggle(f),
                      checkable: true,
                      onDiscard: _busy || f.type == ChangeType.conflict ? null : () => _discard([f]),
                    ),
                  if (_changes.any((f) => f.type != ChangeType.conflict))
                    Align(
                      alignment: Alignment.centerRight,
                      child: TextButton(
                        onPressed: _busy
                            ? null
                            : () => _discard([
                                for (final f in _changes)
                                  if (f.type != ChangeType.conflict) f,
                              ]),
                        child: Text(AppStrings.t('worktrees.discardAll')),
                      ),
                    ),
                  if (_changes.isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 4),
                      child: Text(
                        AppStrings.t('worktrees.stageHint'),
                        style: TextStyle(color: YggColors.textFaint, fontSize: 11.5),
                      ),
                    ),
                  _actions(),
                  ..._terminals(),
                  if (!widget.worktree.main) ...[
                    const SizedBox(height: 20),
                    YggSectionLabel(AppStrings.t('worktrees.commits')),
                    if (_commits.isEmpty) _empty('worktrees.noCommits'),
                    for (final c in _commits)
                      ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text(c.subject, style: TextStyle(color: YggColors.text, fontSize: 14)),
                        subtitle: Text(
                          '${c.short} · ${c.author}',
                          style: TextStyle(color: YggColors.textMuted, fontSize: 12),
                        ),
                        onTap: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => CommitScreen(client: widget.client, repo: widget.repo, commit: c),
                          ),
                        ),
                      ),
                    const SizedBox(height: 24),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                        onPressed: _busy ? null : _delete,
                        icon: const Icon(Icons.delete_outline, size: 18),
                        label: Text(AppStrings.t('worktrees.delete')),
                        style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
                      ),
                    ),
                  ],
                ],
              ),
            ),
    );
  }

  Widget _empty(String key) => Padding(
    padding: const EdgeInsets.symmetric(vertical: 8),
    child: Text(AppStrings.t(key), style: TextStyle(color: YggColors.textFaint)),
  );
}

/// What to tell the user when a change to the repository failed.
String failureMessage(Object? error) {
  if (needsOwnKeyError(error)) return AppStrings.t('worktrees.needsOwnKey');
  final f = gitFailure(error);
  return f.key != null ? AppStrings.t(f.key!) : f.text;
}

/// A failure carries what to do next, so it stays long enough to read; it can also be dismissed.
void showGitNotice(BuildContext context, String message, {required bool failed}) {
  ScaffoldMessenger.of(context).showSnackBar(
    SnackBar(
      content: Text(message),
      duration: Duration(seconds: failed ? 15 : 4),
      showCloseIcon: failed,
    ),
  );
}

class FileChangeRow extends StatelessWidget {
  final FileChange file;
  final VoidCallback onTap;

  /// With [checkable], a box in front shows whether the change is staged; tapping it calls this.
  final VoidCallback? onToggle;
  final bool checkable;
  final VoidCallback? onDiscard;
  const FileChangeRow({
    super.key,
    required this.file,
    required this.onTap,
    this.onToggle,
    this.checkable = false,
    this.onDiscard,
  });

  @override
  Widget build(BuildContext context) {
    return ListTile(
      dense: true,
      contentPadding: EdgeInsets.zero,
      leading: checkable ? Checkbox(value: file.staged, onChanged: onToggle == null ? null : (_) => onToggle!()) : null,
      title: Text(
        file.path,
        style: TextStyle(fontFamily: YggFonts.mono, color: YggColors.text, fontSize: 12.5),
      ),
      subtitle: Text(
        AppStrings.t('worktrees.type.${file.type.name}'),
        style: TextStyle(color: YggColors.textMuted, fontSize: 11.5),
      ),
      trailing: onDiscard == null
          ? null
          : IconButton(
              icon: Icon(Icons.undo, size: 18, color: YggColors.textMuted),
              tooltip: AppStrings.t('worktrees.discard'),
              onPressed: onDiscard,
            ),
      onTap: onTap,
    );
  }
}

/// The files of one commit.
class CommitScreen extends StatefulWidget {
  final YggdrasilClient client;
  final String repo;
  final Commit commit;
  const CommitScreen({super.key, required this.client, required this.repo, required this.commit});

  @override
  State<CommitScreen> createState() => _CommitScreenState();
}

class _CommitScreenState extends State<CommitScreen> {
  late final Future<List<FileChange>> _files = widget.client
      .call('git.show', {'repo': widget.repo, 'sha': widget.commit.sha})
      .then(FileChange.ofCommit);

  @override
  Widget build(BuildContext context) {
    return YggScreen(
      title: widget.commit.short,
      body: FutureBuilder<List<FileChange>>(
        future: _files,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return Center(child: CircularProgressIndicator(color: YggColors.accent));
          }
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              Text(widget.commit.subject, style: TextStyle(color: YggColors.text, fontSize: 15)),
              const SizedBox(height: 12),
              if (snap.hasError) Text(errorText(snap.error), style: TextStyle(color: YggColors.textFaint)),
              for (final f in snap.data ?? const <FileChange>[])
                FileChangeRow(
                  file: f,
                  onTap: () => Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) =>
                          DiffScreen(client: widget.client, repo: widget.repo, file: f, sha: widget.commit.sha),
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }
}

/// Asks for the commit message. The controller lives here so it is disposed only after the dialog has closed.
class _CommitDialog extends StatefulWidget {
  final int staged;
  const _CommitDialog({required this.staged});

  @override
  State<_CommitDialog> createState() => _CommitDialogState();
}

class _CommitDialogState extends State<_CommitDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(AppStrings.t('worktrees.commitTitle')),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(AppStrings.t('worktrees.commitSummary').replaceAll('{n}', '${widget.staged}')),
          const SizedBox(height: 12),
          TextField(controller: _controller, autofocus: true, minLines: 1, maxLines: 4),
        ],
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(AppStrings.t('worktrees.cancel'))),
        TextButton(
          onPressed: () => Navigator.pop(context, _controller.text.trim()),
          child: Text(AppStrings.t('worktrees.commit')),
        ),
      ],
    );
  }
}
