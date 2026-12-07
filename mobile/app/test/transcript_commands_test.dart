import 'package:app/projects/claude_transcript_view.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('a slash command reads as it was typed', () {
    const clear =
        '<command-name>/clear</command-name>\n'
        '            <command-message>clear</command-message>\n'
        '            <command-args></command-args>';
    expect(userTextShown(clear), '/clear');
    const withArgs =
        '<command-message>review</command-message>\n'
        '<command-name>/review</command-name>\n'
        '<command-args>the login form</command-args>';
    expect(userTextShown(withArgs), '/review the login form');
  });

  test("a command's output is not shown", () {
    expect(
      userTextShown('<local-command-stdout></local-command-stdout>'),
      isNull,
    );
    expect(
      userTextShown(
        '<local-command-stdout>Compacted\nsummary</local-command-stdout>',
      ),
      isNull,
    );
  });

  test('anything else is left as written, tags included', () {
    for (final text in [
      'hello',
      'what does <command-name>/clear</command-name> mean?',
      '<div>x</div>',
    ]) {
      expect(userTextShown(text), text);
    }
  });
}
