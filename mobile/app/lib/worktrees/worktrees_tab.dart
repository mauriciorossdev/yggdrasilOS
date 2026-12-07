import 'dart:async';

import 'package:flutter/material.dart';

import '../l10n/app_strings.dart';
import '../services/yggdrasil_client.dart';
import '../theme/ygg_theme.dart';
import '../ui/ui.dart';
import 'worktree_models.dart';
import 'worktree_screen.dart';
import 'write_dialogs.dart';

/// The project's worktrees, repository by repository. Read only: nothing here changes the repository.
/// Like Files and Terminals it talks to the project's own gateway, so the project must be open.
class WorktreesTab extends StatefulWidget {
  final YggdrasilClient? client;
  const WorktreesTab({super.key, required this.client});

  @override
  State<WorktreesTab> createState() => _WorktreesTabState();
}

class _RepoWorktrees {
  final GitRepo repo;
  final Worktrees worktrees;
  const _RepoWorktrees(this.repo, this.worktrees);
}

class _WorktreesTabState extends State<WorktreesTab> {
  List<_RepoWorktrees> _repos = const [];
  String _root = '';
  bool _loading = true, _untrusted = false, _asking = false, _creating = false;
  String? _error, _trustNote;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final client = widget.client;
    if (client == null) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      // The gateway knows this phone's trust only once it has registered.
      await client.whenDeviceRegistered();
      final found = GitRepos.parse(await client.call('git.repos', {}));
      final repos = <_RepoWorktrees>[];
      for (final repo in found.repos) {
        repos.add(_RepoWorktrees(repo, Worktrees.parse(await client.call('git.worktrees', {'repo': repo.path}))));
      }
      if (!mounted) return;
      setState(() {
        _root = found.workspaceRoot;
        _repos = repos;
        _untrusted = false;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _untrusted = isUntrustedError(e);
        _error = _untrusted ? null : errorText(e);
        _loading = false;
      });
    }
  }

  /// Asks for a name and a base, creates the worktree and opens it.
  Future<void> _newWorktree(_RepoWorktrees r) async {
    final client = widget.client;
    if (client == null || _creating) return;
    setState(() => _creating = true);
    try {
      final branches = localBranches(await client.call('git.branches', {'repo': r.repo.path}));
      if (!mounted || branches.isEmpty) return;
      final asked = await showDialog<(String, String)>(
        context: context,
        builder: (_) => NewWorktreeDialog(branches: branches, base: r.worktrees.base ?? branches.first),
      );
      if (asked == null) return;
      final made = await client.call('git.worktreeAdd', {'repo': r.repo.path, 'name': asked.$1, 'base': asked.$2});
      await _load();
      if (!mounted) return;
      final path = made is Map ? made['path']?.toString() : null;
      for (final now in _repos) {
        for (final w in now.worktrees.items) {
          if (w.path == path) await _open(now, w);
        }
      }
    } catch (e) {
      if (mounted) showGitNotice(context, failureMessage(e), failed: true);
    } finally {
      if (mounted) setState(() => _creating = false);
    }
  }

  Future<void> _open(_RepoWorktrees r, Worktree w) async {
    final repoParam = repoParamFor(w, r.repo, _root);
    if (repoParam == null || w.missing) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => WorktreeScreen(
          client: widget.client!,
          worktree: w,
          repo: repoParam,
          mainRepo: r.repo.path,
          base: r.worktrees.base,
        ),
      ),
    );
    if (mounted) await _load();
  }

  /// The git methods never ask for permission, but listing files does: that request shows on the computer
  /// with the "Trust this device" box. Then try again.
  Future<void> _askForTrust() async {
    final client = widget.client;
    if (client == null || _asking) return;
    setState(() {
      _asking = true;
      _trustNote = null;
    });
    String? note;
    try {
      // `text` is what the computer shows on the request (the gateway ignores it): why, and what trusting grants.
      await client.call('fs.list', {
        'relativePath': '',
        'text': AppStrings.t('worktrees.trustReason'),
      }, timeout: const Duration(minutes: 10));
      await _load();
      if (_untrusted) note = AppStrings.t('worktrees.trustNotChecked');
    } catch (e) {
      note = errorText(e);
    }
    if (mounted) {
      setState(() {
        _asking = false;
        _trustNote = note;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.client == null) return _message(AppStrings.t('projects.notOpenOnComputer'));
    if (_loading && !_asking) return Center(child: CircularProgressIndicator(color: YggColors.accent));
    if (_untrusted) return _trustPanel();
    final error = _error;
    if (error != null) return _message(error, retry: true);
    if (_repos.isEmpty) return _message(AppStrings.t('worktrees.noRepo'), retry: true);
    return RefreshIndicator(
      onRefresh: _load,
      color: YggColors.accent,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          for (final r in _repos) ...[
            if (_repos.length > 1) YggSectionLabel(r.repo.name),
            for (final w in r.worktrees.items) Padding(padding: const EdgeInsets.only(bottom: 10), child: _row(r, w)),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton.icon(
                onPressed: _creating ? null : () => _newWorktree(r),
                icon: const Icon(Icons.add, size: 18),
                label: Text(AppStrings.t('worktrees.new')),
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _message(String text, {bool retry = false}) => Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            text,
            textAlign: TextAlign.center,
            style: TextStyle(color: YggColors.textFaint),
          ),
          if (retry) TextButton(onPressed: _load, child: Text(AppStrings.t('worktrees.retry'))),
        ],
      ),
    ),
  );

  Widget _trustPanel() => ListView(
    padding: const EdgeInsets.all(24),
    children: [
      Text(AppStrings.t('worktrees.trustTitle'), style: TextStyle(color: YggColors.text, fontSize: 16)),
      const SizedBox(height: 12),
      Text(AppStrings.t('worktrees.trustHow'), style: TextStyle(color: YggColors.textMuted, height: 1.4)),
      const SizedBox(height: 12),
      // Said before asking, because the box grants much more than looking.
      Text(AppStrings.t('worktrees.trustGrants'), style: TextStyle(color: YggColors.textMuted, height: 1.4)),
      const SizedBox(height: 20),
      YggNavButton(
        primary: true,
        icon: Icons.verified_user_outlined,
        label: AppStrings.t(_asking ? 'worktrees.trustWaiting' : 'worktrees.trustAsk'),
        onTap: _asking ? null : () => unawaited(_askForTrust()),
      ),
      TextButton(onPressed: _asking ? null : _load, child: Text(AppStrings.t('worktrees.retry'))),
      if (_trustNote != null)
        Text(
          _trustNote!,
          textAlign: TextAlign.center,
          style: TextStyle(color: YggColors.textFaint),
        ),
    ],
  );

  Widget _row(_RepoWorktrees r, Worktree w) {
    final repoParam = repoParamFor(w, r.repo, _root);
    final openable = repoParam != null && !w.missing;
    final name = w.branch ?? AppStrings.t('worktrees.detached');
    final facts = [
      if (w.main) AppStrings.t('worktrees.main'),
      if (w.missing) AppStrings.t('worktrees.missing'),
      if (w.locked) AppStrings.t('worktrees.locked'),
      if (!w.missing)
        w.changes == 0 ? AppStrings.t('worktrees.clean') : AppStrings.tp('worktrees.changes', {'n': '${w.changes}'}),
      if (!w.main && w.ahead > 0) AppStrings.tp('worktrees.ahead', {'n': '${w.ahead}'}),
    ];
    return YggCard(
      onTap: openable ? () => _open(r, w) : null,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  name,
                  style: TextStyle(color: openable ? YggColors.text : YggColors.textMuted, fontSize: 15),
                ),
              ),
              if (w.agentRunning) ...[
                Icon(Icons.circle, size: 8, color: YggColors.working),
                const SizedBox(width: 6),
                Text(AppStrings.t('worktrees.agent'), style: TextStyle(color: YggColors.textMuted, fontSize: 12)),
              ],
            ],
          ),
          const SizedBox(height: 4),
          Text(facts.join(' · '), style: TextStyle(color: YggColors.textMuted, fontSize: 12.5)),
          const SizedBox(height: 4),
          Text(
            w.path,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(fontFamily: YggFonts.mono, color: YggColors.textFainter, fontSize: 11),
          ),
          if (repoParam == null && !w.missing) ...[
            const SizedBox(height: 4),
            Text(AppStrings.t('worktrees.outside'), style: TextStyle(color: YggColors.textFaint, fontSize: 12)),
          ],
        ],
      ),
    );
  }
}
