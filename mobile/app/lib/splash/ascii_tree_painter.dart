import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/widgets.dart';

import 'ascii_tree_shape.dart';

const String _scramble = r'01#$%&*+=/\|<>{}[]?';
const List<Color> _colors = [Color(0xFFE8D6C2), Color(0xFFF0B46A), Color(0xFFD97757)]; // ink, amber, flame
const Color splashNight = Color(0xFF120F0D);
const Color splashBone = Color(0xFFF1EFE7);
const double treeFontPx = 8;

/// Grows the tree and paints it. Glyphs that finished their "decode" are recorded once
/// into a [ui.Picture] (a few per frame as the growth advances), so each frame draws
/// those plus only the glyphs still scrambling.
class AsciiTreeController extends ChangeNotifier {
  AsciiTreeController({
    required this.layout,
    required this.cw,
    required this.ch,
    required this.fontFamily,
    this.reducedMotion = false,
  }) {
    if (reducedMotion) _advance(double.infinity);
  }

  final TreeLayout layout;
  final double cw, ch;
  final String fontFamily;
  final bool reducedMotion;

  final List<ui.Picture> _settledPics = [];
  final Map<int, ui.Paragraph> _paragraphs = {};
  final math.Random _random = math.Random(5);
  int _settled = 0;
  double _g = 0;
  List<_Flicker> _flicks = [];
  int _tick = 0;

  bool get finished => _settled >= layout.glyphs.length;

  /// Moves the growth clock to [g] (fine-grid cells grown so far) at wall time [seconds].
  void update(double g, double seconds) {
    _advance(g);
    _tick++;
    if (!reducedMotion && _settled > 0) _wind(seconds);
    notifyListeners();
  }

  void _advance(double g) {
    _g = g;
    final glyphs = layout.glyphs;
    if (_settled >= glyphs.length || glyphs[_settled].birth + decode > g) return;
    final recorder = ui.PictureRecorder();
    final canvas = Canvas(recorder);
    while (_settled < glyphs.length && glyphs[_settled].birth + decode <= g) {
      final e = glyphs[_settled++];
      _draw(canvas, e, e.ch, e.alpha);
    }
    _settledPics.add(recorder.endRecording());
  }

  // Wind: a few leaf glyphs flicker over the settled layer, then restore.
  void _wind(double seconds) {
    _flicks = _flicks.where((f) => seconds < f.until).toList();
    if (_tick % 3 != 0) return;
    for (var k = 0; k < 4; k++) {
      final e = layout.glyphs[_random.nextInt(_settled)];
      if (e.leaf) _flicks.add(_Flicker(e, seconds + 0.3 + _random.nextDouble() * 0.5));
    }
  }

  ui.Paragraph _paragraph(String ch, int color, double alpha) {
    final bucket = (alpha * 12).round().clamp(0, 12);
    final key = (ch.codeUnitAt(0) << 8) | (color << 4) | bucket;
    return _paragraphs.putIfAbsent(key, () {
      final builder = ui.ParagraphBuilder(ui.ParagraphStyle(textAlign: TextAlign.left, maxLines: 1))
        ..pushStyle(
          ui.TextStyle(
            color: _colors[color].withValues(alpha: bucket / 12),
            fontFamily: fontFamily,
            fontSize: treeFontPx,
            height: 1.08,
          ),
        )
        ..addText(ch);
      return builder.build()..layout(ui.ParagraphConstraints(width: cw * 2));
    });
  }

  void _draw(Canvas canvas, Glyph e, String ch, double alpha, {int? color}) {
    canvas.drawParagraph(_paragraph(ch, color ?? e.color, alpha), Offset(e.x, e.y));
  }

  /// The ground's warm glow behind the tree, as it fades in with the growth.
  void paint(Canvas canvas, Size size) {
    final lightUp = reducedMotion ? 1.0 : (_g / (140 * scale)).clamp(0.0, 1.0);
    final center = Offset(layout.centerX, layout.groundY - size.height * 0.2);
    final radius = size.width * 0.7;
    canvas.drawCircle(
      center,
      radius,
      Paint()
        ..shader = ui.Gradient.radial(center, radius, [
          _colors[flameColor].withValues(alpha: 0.14 * lightUp),
          _colors[flameColor].withValues(alpha: 0),
        ]),
    );
    for (final pic in _settledPics) {
      canvas.drawPicture(pic);
    }
    final glyphs = layout.glyphs;
    // Still decoding: random characters first, in amber.
    for (var i = _settled; i < glyphs.length; i++) {
      final e = glyphs[i];
      if (e.birth > _g) break;
      final a = 0.5 + (_g - e.birth) / decode / 2;
      _draw(canvas, e, _scramble[_random.nextInt(_scramble.length)], a.clamp(0.0, 1.0), color: amberColor);
    }
    // Flickers repaint the cell on the night background first, so the settled glyph under it does not show through.
    for (final f in _flicks) {
      canvas.drawRect(Rect.fromLTWH(f.e.x, f.e.y, cw, ch), Paint()..color = splashNight);
      _draw(canvas, f.e, f.e.n > 0.5 ? '*' : "'", f.e.alpha);
    }
  }

  @override
  void dispose() {
    for (final pic in _settledPics) {
      pic.dispose();
    }
    _settledPics.clear();
    super.dispose();
  }
}

class _Flicker {
  final Glyph e;
  final double until;
  _Flicker(this.e, this.until);
}

class AsciiTreePainter extends CustomPainter {
  AsciiTreePainter(this.controller) : super(repaint: controller);
  final AsciiTreeController controller;

  @override
  void paint(Canvas canvas, Size size) => controller.paint(canvas, size);

  @override
  bool shouldRepaint(AsciiTreePainter old) => old.controller != controller;
}

/// Width of one monospace cell at [treeFontPx], measured from the bundled face.
double measureCell(String fontFamily) {
  final p =
      (ui.ParagraphBuilder(ui.ParagraphStyle())
            ..pushStyle(ui.TextStyle(fontFamily: fontFamily, fontSize: treeFontPx))
            ..addText('M'))
          .build()
        ..layout(const ui.ParagraphConstraints(width: 100));
  final w = p.maxIntrinsicWidth;
  p.dispose();
  return w > 0 ? w : treeFontPx * 0.6;
}
