import 'package:flutter/material.dart';

import '../l10n/app_strings.dart';
import '../services/yggdrasil_client.dart';
import '../theme/ygg_theme.dart';
import '../ui/ui.dart';
import 'line_diff.dart';
import 'worktree_models.dart';

/// One file's changes in a single column: everything not committed, or what one commit did to it.
class DiffScreen extends StatefulWidget {
  final YggdrasilClient client;
  final String repo;
  final FileChange file;

  /// A commit to look at; null for the uncommitted changes.
  final String? sha;

  const DiffScreen({super.key, required this.client, required this.repo, required this.file, this.sha});

  @override
  State<DiffScreen> createState() => _DiffScreenState();
}

class _DiffScreenState extends State<DiffScreen> {
  List<DiffLine>? _lines;
  String? _message;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final res = await widget.client.call('git.diff2', {
        'repo': widget.repo,
        'path': widget.file.path,
        'mode': widget.sha == null ? 'head' : 'commit',
        if (widget.sha != null) 'sha': widget.sha,
        if (widget.sha != null && widget.file.origPath != null) 'origPath': widget.file.origPath,
      });
      final m = res is Map ? res : const {};
      if (!mounted) return;
      final before = m['original']?.toString() ?? '', after = m['modified']?.toString() ?? '';
      setState(() {
        if (m['binary'] == true) {
          _message = AppStrings.t('worktrees.binary');
        } else if (m['tooLarge'] == true || before.length > maxDiffChars || after.length > maxDiffChars) {
          _message = AppStrings.t('worktrees.tooLarge');
        } else {
          final lines = foldUnchanged(diffLines(before, after));
          if (lines.every((l) => l.kind == DiffKind.gap)) {
            _message = AppStrings.t('worktrees.noTextChanges');
          } else {
            _lines = lines;
          }
        }
      });
    } catch (e) {
      if (mounted) setState(() => _message = errorText(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final lines = _lines;
    return YggScreen(
      title: widget.file.path.split('/').last,
      body: _message != null
          ? Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  _message!,
                  textAlign: TextAlign.center,
                  style: TextStyle(color: YggColors.textFaint),
                ),
              ),
            )
          : lines == null
          ? Center(child: CircularProgressIndicator(color: YggColors.accent))
          // Wraps long lines: easier to read on a phone than scrolling each one sideways.
          : ListView.builder(
              padding: const EdgeInsets.symmetric(vertical: 8),
              itemCount: lines.length,
              itemBuilder: (context, i) => _DiffRow(lines[i]),
            ),
    );
  }
}

class _DiffRow extends StatelessWidget {
  final DiffLine line;
  const _DiffRow(this.line);

  static const _added = Color(0xFF3F9E5A), _removed = Color(0xFFD0594A);

  @override
  Widget build(BuildContext context) {
    final style = TextStyle(fontFamily: YggFonts.mono, fontSize: 11.5, height: 1.35, color: YggColors.text);
    if (line.kind == DiffKind.gap) {
      return Padding(
        padding: const EdgeInsets.symmetric(vertical: 6),
        child: Text(
          AppStrings.tp('worktrees.hidden', {'n': '${line.hidden}'}),
          textAlign: TextAlign.center,
          style: style.copyWith(color: YggColors.textFainter),
        ),
      );
    }
    final color = switch (line.kind) {
      DiffKind.add => _added,
      DiffKind.del => _removed,
      _ => null,
    };
    final sign = line.kind == DiffKind.add ? '+' : (line.kind == DiffKind.del ? '-' : ' ');
    return Container(
      color: color?.withValues(alpha: 0.18),
      padding: const EdgeInsets.symmetric(horizontal: 8),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 34,
            child: Text('${line.newNo ?? line.oldNo}', style: style.copyWith(color: YggColors.textFainter)),
          ),
          SizedBox(
            width: 12,
            child: Text(sign, style: style.copyWith(color: color)),
          ),
          Expanded(child: Text(line.text, style: style)),
        ],
      ),
    );
  }
}
