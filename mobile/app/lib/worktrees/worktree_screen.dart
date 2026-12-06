import 'package:flutter/material.dart';

import '../l10n/app_strings.dart';
import '../services/yggdrasil_client.dart';
import '../theme/ygg_theme.dart';
import '../ui/ui.dart';
import 'diff_screen.dart';
import 'worktree_models.dart';

/// One worktree: what is not committed yet, and (for a linked worktree) the commits it has over the base.
class WorktreeScreen extends StatefulWidget {
  final YggdrasilClient client;
  final Worktree worktree;

  /// What the git calls take as `repo` to read inside this worktree.
  final String repo;
  final String? base;

  const WorktreeScreen({super.key, required this.client, required this.worktree, required this.repo, this.base});

  @override
  State<WorktreeScreen> createState() => _WorktreeScreenState();
}

class _WorktreeScreenState extends State<WorktreeScreen> {
  List<FileChange> _changes = const [];
  List<Commit> _commits = const [];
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
      if (!mounted) return;
      setState(() {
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
    var failed = false;
    try {
      await widget.client.call(method, {'repo': widget.repo, ...params}, timeout: const Duration(minutes: 3));
      ok = true;
    } catch (e) {
      failed = true;
      if (needsOwnKeyError(e)) {
        message = AppStrings.t('worktrees.needsOwnKey');
      } else {
        final f = gitFailure(e);
        message = f.key != null ? AppStrings.t(f.key!) : f.text;
      }
    }
    if (!mounted) return ok;
    setState(() => _busy = false);
    if (message != null) {
      // A failure carries what to do next, so it stays long enough to read; it can also be dismissed.
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(message),
          duration: Duration(seconds: failed ? 15 : 4),
          showCloseIcon: failed,
        ),
      );
    }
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

  Widget _actions() => Padding(
    padding: const EdgeInsets.only(top: 8),
    child: Row(
      children: [
        FilledButton(
          onPressed: _busy || !_changes.any((f) => f.staged) ? null : _commit,
          child: Text(AppStrings.t('worktrees.commit')),
        ),
        const SizedBox(width: 12),
        if (widget.worktree.branch != null)
          OutlinedButton(onPressed: _busy ? null : _push, child: Text(AppStrings.t('worktrees.push'))),
        if (_busy) ...[
          const SizedBox(width: 16),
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

class FileChangeRow extends StatelessWidget {
  final FileChange file;
  final VoidCallback onTap;

  /// With [checkable], a box in front shows whether the change is staged; tapping it calls this.
  final VoidCallback? onToggle;
  final bool checkable;
  const FileChangeRow({super.key, required this.file, required this.onTap, this.onToggle, this.checkable = false});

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
