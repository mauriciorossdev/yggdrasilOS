// Line diff of two whole files, computed on the phone: the gateway sends both sides (`git.diff2`), not a
// patch. Myers' algorithm, with a cap so a rewrite of a big file cannot freeze the screen. Pure Dart.

/// Above this many characters on either side the phone does not try.
const int maxDiffChars = 200000;

/// Above this many added+removed lines the exact diff is not worth its memory: the changed middle is
/// shown as removed then added.
const int _maxEdits = 2000;

/// Unchanged lines kept around each change.
const int diffContext = 3;

enum DiffKind { same, add, del, gap }

class DiffLine {
  final DiffKind kind;
  final String text;

  /// Line numbers in the old and new file (null where the line does not exist there).
  final int? oldNo, newNo;

  /// For a gap: how many unchanged lines it hides.
  final int hidden;
  const DiffLine(this.kind, this.text, {this.oldNo, this.newNo, this.hidden = 0});
}

List<String> _lines(String s) {
  if (s.isEmpty) return const [];
  final parts = s.replaceAll('\r\n', '\n').split('\n');
  if (parts.last.isEmpty) parts.removeLast();
  return parts;
}

/// Every line of both files, in order, marked same / removed / added.
List<DiffLine> diffLines(String before, String after) {
  final a = _lines(before), b = _lines(after);
  var start = 0;
  while (start < a.length && start < b.length && a[start] == b[start]) {
    start++;
  }
  var endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] == b[endB - 1]) {
    endA--;
    endB--;
  }
  final out = <DiffLine>[for (var i = 0; i < start; i++) DiffLine(DiffKind.same, a[i], oldNo: i + 1, newNo: i + 1)];
  final midA = a.sublist(start, endA), midB = b.sublist(start, endB);
  var x = start, y = start;
  for (final kind in _myers(midA, midB)) {
    switch (kind) {
      case DiffKind.same:
        out.add(DiffLine(kind, a[x], oldNo: x + 1, newNo: y + 1));
        x++;
        y++;
      case DiffKind.del:
        out.add(DiffLine(kind, a[x], oldNo: x + 1));
        x++;
      default:
        out.add(DiffLine(DiffKind.add, b[y], newNo: y + 1));
        y++;
    }
  }
  for (var i = endA, j = endB; i < a.length; i++, j++) {
    out.add(DiffLine(DiffKind.same, a[i], oldNo: i + 1, newNo: j + 1));
  }
  return out;
}

/// The edit script turning [a] into [b].
List<DiffKind> _myers(List<String> a, List<String> b) {
  final n = a.length, m = b.length;
  List<DiffKind> replaced() => [for (var i = 0; i < n; i++) DiffKind.del, for (var j = 0; j < m; j++) DiffKind.add];
  if (n == 0 || m == 0) return replaced();
  final max = n + m < _maxEdits ? n + m : _maxEdits;
  final v = List<int>.filled(2 * max + 2, 0);
  final trace = <List<int>>[];
  for (var d = 0; d <= max; d++) {
    // Only the diagonals -d..d can have changed: keep that slice for the walk back.
    trace.add([for (var k = -d; k <= d; k++) v[max + k]]);
    for (var k = -d; k <= d; k += 2) {
      var x = (k == -d || (k != d && v[max + k - 1] < v[max + k + 1])) ? v[max + k + 1] : v[max + k - 1] + 1;
      var y = x - k;
      while (x < n && y < m && a[x] == b[y]) {
        x++;
        y++;
      }
      v[max + k] = x;
      if (x >= n && y >= m) return _walkBack(trace, n, m);
    }
  }
  return replaced();
}

List<DiffKind> _walkBack(List<List<int>> trace, int n, int m) {
  final script = <DiffKind>[];
  var x = n, y = m;
  for (var d = trace.length - 1; d > 0; d--) {
    final v = trace[d]; // v[k + d], as it was before step d
    int at(int k) => (k < -d || k > d) ? 0 : v[k + d];
    final k = x - y;
    final down = k == -d || (k != d && at(k - 1) < at(k + 1));
    final prevK = down ? k + 1 : k - 1;
    final prevX = at(prevK), prevY = prevX - prevK;
    while (x > prevX && y > prevY && x > (down ? prevX : prevX + 1)) {
      script.add(DiffKind.same);
      x--;
      y--;
    }
    script.add(down ? DiffKind.add : DiffKind.del);
    x = prevX;
    y = prevY;
  }
  while (x > 0 && y > 0) {
    script.add(DiffKind.same);
    x--;
    y--;
  }
  return script.reversed.toList();
}

/// Folds long unchanged stretches into one gap line, keeping [diffContext] lines around each change.
List<DiffLine> foldUnchanged(List<DiffLine> lines) {
  final keep = List<bool>.filled(lines.length, false);
  for (var i = 0; i < lines.length; i++) {
    if (lines[i].kind == DiffKind.same) continue;
    for (var j = i - diffContext; j <= i + diffContext; j++) {
      if (j >= 0 && j < lines.length) keep[j] = true;
    }
  }
  final out = <DiffLine>[];
  var hidden = 0;
  void flush() {
    if (hidden > 0) out.add(DiffLine(DiffKind.gap, '', hidden: hidden));
    hidden = 0;
  }

  for (var i = 0; i < lines.length; i++) {
    if (keep[i]) {
      flush();
      out.add(lines[i]);
    } else {
      hidden++;
    }
  }
  flush();
  return out;
}
