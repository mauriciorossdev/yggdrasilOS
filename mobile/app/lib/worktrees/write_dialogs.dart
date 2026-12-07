import 'package:flutter/material.dart';

import '../l10n/app_strings.dart';
import '../theme/ygg_theme.dart';
import 'worktree_models.dart';

/// Name and base branch of a worktree to create. Pops `(name, base)`, or nothing when cancelled.
class NewWorktreeDialog extends StatefulWidget {
  final List<String> branches;
  final String base;
  const NewWorktreeDialog({super.key, required this.branches, required this.base});

  @override
  State<NewWorktreeDialog> createState() => _NewWorktreeDialogState();
}

class _NewWorktreeDialogState extends State<NewWorktreeDialog> {
  final _name = TextEditingController();
  late String _base = widget.branches.contains(widget.base) ? widget.base : widget.branches.first;

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final slug = worktreeSlug(_name.text);
    return AlertDialog(
      title: Text(AppStrings.t('worktrees.new')),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              controller: _name,
              autofocus: true,
              autocorrect: false,
              decoration: InputDecoration(labelText: AppStrings.t('worktrees.newName')),
              onChanged: (_) => setState(() {}),
            ),
            if (slug.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                AppStrings.tp('worktrees.newBranch', {'branch': 'ygg/$slug'}),
                style: TextStyle(color: YggColors.textMuted, fontSize: 12),
              ),
            ],
            const SizedBox(height: 16),
            Text(AppStrings.t('worktrees.newBase'), style: TextStyle(color: YggColors.textMuted, fontSize: 12)),
            DropdownButton<String>(
              value: _base,
              isExpanded: true,
              items: [for (final b in widget.branches) DropdownMenuItem(value: b, child: Text(b))],
              onChanged: (v) => setState(() => _base = v ?? _base),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(AppStrings.t('worktrees.cancel'))),
        TextButton(
          onPressed: slug.isEmpty ? null : () => Navigator.pop(context, (slug, _base)),
          child: Text(AppStrings.t('worktrees.create')),
        ),
      ],
    );
  }
}

/// Title and description of a pull request, showing which branch goes into which. Pops `(title, body)`.
class PullRequestDialog extends StatefulWidget {
  final String branch, base, title, body;
  const PullRequestDialog({
    super.key,
    required this.branch,
    required this.base,
    required this.title,
    required this.body,
  });

  @override
  State<PullRequestDialog> createState() => _PullRequestDialogState();
}

class _PullRequestDialogState extends State<PullRequestDialog> {
  late final _title = TextEditingController(text: widget.title);
  late final _body = TextEditingController(text: widget.body);

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(AppStrings.t('worktrees.pr')),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              '${widget.branch} → ${widget.base}',
              style: TextStyle(fontFamily: YggFonts.mono, color: YggColors.text, fontSize: 12.5),
            ),
            const SizedBox(height: 4),
            Text(AppStrings.t('worktrees.prPushes'), style: TextStyle(color: YggColors.textMuted, fontSize: 12)),
            TextField(
              controller: _title,
              decoration: InputDecoration(labelText: AppStrings.t('worktrees.prTitle')),
              onChanged: (_) => setState(() {}),
            ),
            TextField(
              controller: _body,
              minLines: 2,
              maxLines: 6,
              decoration: InputDecoration(labelText: AppStrings.t('worktrees.prBody')),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: Text(AppStrings.t('worktrees.cancel'))),
        TextButton(
          onPressed: _title.text.trim().isEmpty
              ? null
              : () => Navigator.pop(context, (_title.text.trim(), _body.text.trim())),
          child: Text(AppStrings.t('worktrees.prCreate')),
        ),
      ],
    );
  }
}
