import 'dart:math';

import 'package:app/worktrees/line_diff.dart';
import 'package:flutter_test/flutter_test.dart';

String side(List<DiffLine> d, DiffKind drop) =>
    d.where((l) => l.kind != drop && l.kind != DiffKind.gap).map((l) => '${l.text}\n').join();

String show(List<DiffLine> d) => d
    .map(
      (l) => switch (l.kind) {
        DiffKind.add => '+${l.text}',
        DiffKind.del => '-${l.text}',
        DiffKind.same => ' ${l.text}',
        DiffKind.gap => '@${l.hidden}',
      },
    )
    .join('|');

void main() {
  test('one changed line', () {
    expect(show(diffLines('a\nb\nc\n', 'a\nx\nc\n')), ' a|-b|+x| c');
  });

  test('new file, deleted file, no change', () {
    expect(show(diffLines('', 'a\nb\n')), '+a|+b');
    expect(show(diffLines('a\nb\n', '')), '-a|-b');
    expect(show(diffLines('a\n', 'a\n')), ' a');
  });

  test('insertions and removals in the middle, with line numbers', () {
    final d = diffLines('1\n2\n3\n4\n5\n', '1\n3\n4\nnew\n5\n');
    expect(show(d), ' 1|-2| 3| 4|+new| 5');
    expect(d.map((l) => l.oldNo), [1, 2, 3, 4, null, 5]);
    expect(d.map((l) => l.newNo), [1, null, 2, 3, 4, 5]);
  });

  test('windows line endings are not a change', () {
    expect(diffLines('a\r\nb\r\n', 'a\nb\n').every((l) => l.kind == DiffKind.same), isTrue);
  });

  test('both sides can always be rebuilt from the diff', () {
    final r = Random(7);
    String file() => [for (var i = r.nextInt(30); i > 0; i--) 'line ${r.nextInt(5)}\n'].join();
    for (var i = 0; i < 400; i++) {
      final a = file(), b = file();
      final d = diffLines(a, b);
      expect(side(d, DiffKind.add), a, reason: 'old side of #$i');
      expect(side(d, DiffKind.del), b, reason: 'new side of #$i');
    }
  });

  test('a total rewrite of a big file still answers, past the exact cap', () {
    final a = [for (var i = 0; i < 3000; i++) 'a$i\n'].join(), b = [for (var i = 0; i < 3000; i++) 'b$i\n'].join();
    final d = diffLines(a, b);
    expect(side(d, DiffKind.add), a);
    expect(side(d, DiffKind.del), b);
  });

  test('long unchanged stretches fold, keeping three lines around a change', () {
    final a = [for (var i = 1; i <= 20; i++) '$i\n'].join();
    final folded = foldUnchanged(diffLines(a, a.replaceFirst('10\n', 'ten\n')));
    expect(show(folded), '@6| 7| 8| 9|-10|+ten| 11| 12| 13|@7');
  });
}
