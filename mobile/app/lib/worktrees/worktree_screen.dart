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
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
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
                  for (final f in _changes) FileChangeRow(file: f, onTap: () => _openDiff(f)),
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
  const FileChangeRow({super.key, required this.file, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return ListTile(
      dense: true,
      contentPadding: EdgeInsets.zero,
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
