import 'dart:math' as math;

/// The ASCII Yggdrasil of the desktop boot screen, ported from
/// packages/app-desktop/src/renderer/src/onboarding/asciiTree.ts.
///
/// The shape is generated on a coarse grid with fixed seeds (the same tree every
/// time), rasterized [scale] times finer, then sampled once per character cell.
/// The generator keeps the exact order of random draws of the TypeScript, so the
/// tree is the same one. Not ported: the circuit traces the roots fray into, the
/// amber pulses and the per-step realms (the phone splash has no stages).
///
/// Pure Dart: no Flutter imports, so it is tested without a widget tree.

const int gridW = 170, gridH = 140, groundRow0 = 100;
const double scale = 1.7;
final int sw = (gridW * scale).ceil();
final int sh = (gridH * scale).ceil();
final int sGround = (groundRow0 * scale).round();
final double scx = (gridW / 2) * scale;

/// Fine-grid rows of organic root under the ground.
const double rootBand = 7 * scale;

/// Fine-grid cells of growth per second, and how long a glyph scrambles before settling.
const double growthSpeed = 34 * scale;
const double decode = 6 * scale;

const String _dense = '@#%&8', _mid = '*+=x%', _light = ':;~-', _edge = ".'`,";

enum CellKind { wood, root, leaf }

class Cell {
  final int x, y;
  final CellKind kind;
  final double birth;
  final double ang;
  final int edge;
  final double r;
  final double dn;
  const Cell(this.x, this.y, this.kind, this.birth, {this.ang = 0, this.edge = 0, this.r = 0, this.dn = 1});
}

class Tip {
  final double x, y, b;
  final bool mid;
  const Tip(this.x, this.y, this.b, {this.mid = false});
}

class Box {
  int x0 = 1 << 30, x1 = 0, y0 = 1 << 30, y1 = 0;
}

class TreeShape {
  final Map<int, Cell> map;
  final Box box;
  final List<Tip> tips;
  const TreeShape(this.map, this.box, this.tips);
}

/// Colors a glyph can take, as indexes so the painter can cache by them.
const int inkColor = 0, amberColor = 1, flameColor = 2;

class Glyph {
  final double x, y;
  final String ch;
  final int color;
  final double alpha;
  final double birth;
  final bool leaf, root;
  final double n;
  final int col, row;
  const Glyph(
    this.x,
    this.y,
    this.ch,
    this.color,
    this.alpha,
    this.birth,
    this.leaf,
    this.n,
    this.root,
    this.col,
    this.row,
  );
}

/// The linear congruential generator of the TypeScript (`seed * 1664525 + 1013904223 >>> 0`).
/// The product stays under 2^53, so it is exact in both languages.
double Function() rng(int seed) {
  var s = seed;
  return () {
    s = (s * 1664525 + 1013904223) & 0xFFFFFFFF;
    return s / 4294967296;
  };
}

/// Stable per-character noise in [0, 1). Mirrors the TypeScript's double arithmetic
/// (its multiply loses low bits past 2^53) so the same cells get the same characters.
double hash(int a, int b) {
  var x = (a * 374761393 + b * 668265263) & 0xFFFFFFFF;
  final v = (x ^ (x >>> 13)).toSigned(32);
  x = (v * 1274126177).toDouble().toInt() & 0xFFFFFFFF;
  return ((x ^ (x >>> 16)) & 0xFFFFFFFF) / 4294967296;
}

/// JavaScript's Math.round: halves go up, also for negatives.
int _round(double v) => (v + 0.5).floor();

TreeShape buildShape() {
  final r = rng(7), nn = rng(99); // r drives the shape, nn only the fine-grid rim noise
  final map = <int, Cell>{};
  void put(
    double fx,
    double fy,
    CellKind kind,
    double birth, {
    double ang = 0,
    int edge = 0,
    double rad = 0,
    double dn = 1,
  }) {
    final x = _round(fx), y = _round(fy);
    if (x < 0 || y < 0 || x >= sw || y >= sh) return;
    final k = x + y * sw;
    final cur = map[k];
    if (cur != null && kind == CellKind.leaf) return; // first cluster to claim a cell keeps it
    if (cur == null || kind == CellKind.wood || birth < cur.birth) {
      map[k] = Cell(x, y, kind, birth, ang: ang, edge: edge, r: rad, dn: dn);
    }
  }

  final tips = <Tip>[];
  final sub = scale.ceil();

  void limb(
    double x,
    double y,
    double ang,
    double len,
    double thick,
    int depth,
    double birth,
    bool root, [
    double drawScale = 1,
  ]) {
    if (!root && depth <= 1) tips.add(Tip(x, y, birth, mid: true)); // foliage along the outer limbs too
    final steps = len.ceil();
    for (var i = 0; i <= steps; i++) {
      final th = thick * (1 - (i / steps) * 0.35);
      final rS = math.max(0.5, th / 2) * scale;
      for (var j = 0; j < sub; j++) {
        final t = i + j / sub;
        final cx = (x + math.cos(ang) * t * drawScale) * scale, cy = (y + math.sin(ang) * t * drawScale) * scale;
        final c = rS.ceil();
        for (var dx = -c; dx <= c; dx++) {
          for (var dy = -c; dy <= c; dy++) {
            if (dx * dx + dy * dy <= rS * rS + 0.3) {
              put(
                cx + dx,
                cy + dy,
                root ? CellKind.root : CellKind.wood,
                (birth + t) * scale,
                ang: ang,
                edge: dx.abs() >= rS - 0.7 ? dx.sign : 0,
                rad: rS / scale,
              );
            }
          }
        }
      }
      ang += (r() - 0.5) * 0.08;
    }
    final ex = x + math.cos(ang) * steps * drawScale, ey = y + math.sin(ang) * steps * drawScale, eb = birth + steps;
    if (depth <= 0) {
      if (!root) tips.add(Tip(ex, ey, eb));
      return;
    }
    final n = root ? 2 : (r() < 0.35 ? 3 : 2);
    for (var k = 0; k < n; k++) {
      final spread = root ? 0.55 : 0.42 + r() * 0.25;
      final a = ang + (n == 2 ? (k > 0 ? spread : -spread) : (k - 1) * spread * 1.1) + (r() - 0.5) * 0.15;
      limb(ex, ey, a, len * (0.68 + r() * 0.12), thick * 0.66, depth - 1, eb, root);
    }
  }

  const bx = gridW / 2;
  limb(
    bx,
    groundRow0.toDouble(),
    -math.pi / 2,
    24,
    7,
    5,
    0,
    false,
    0.9,
  ); // trunk drawn 10% short; the crown keeps its shape
  limb(bx, groundRow0 + 1.0, math.pi / 2 + 0.7, 9, 4, 3, 4, true);
  limb(bx, groundRow0 + 1.0, math.pi / 2 - 0.7, 9, 4, 3, 4, true);
  limb(bx, groundRow0 + 1.0, math.pi / 2, 7, 3, 2, 6, true);

  for (var cl = 0; cl < tips.length; cl++) {
    final tp = tips[cl];
    final rad = (tp.mid ? 2.8 : 3.6) + r() * 2.6, radS = rad * scale;
    for (var dx = -radS.ceil(); dx <= radS; dx++) {
      for (var dy = -radS.ceil(); dy <= radS * 0.85; dy++) {
        final dyy = dy * 1.15;
        final d = math.sqrt(dx * dx + dyy * dyy) / scale;
        if (d <= rad * (0.82 + nn() * 0.3)) {
          put(
            tp.x * scale + dx,
            tp.y * scale + dy,
            CellKind.leaf,
            (tp.b + 2 + d * 1.6 + nn() * 4) * scale,
            dn: d / rad,
          );
        }
      }
    }
  }

  final box = Box();
  for (final c in map.values) {
    box.x0 = math.min(box.x0, c.x);
    box.x1 = math.max(box.x1, c.x);
    box.y0 = math.min(box.y0, c.y);
    box.y1 = math.max(box.y1, c.y);
  }
  return TreeShape(map, box, [for (final t in tips) Tip(t.x * scale, t.y * scale, t.b, mid: t.mid)]);
}

/// Branches follow their angle; foliage gets denser toward each cluster's heart.
String glyphFor(Cell c, double n) {
  if (c.kind == CellKind.leaf) {
    final dn = c.dn;
    final set = dn < 0.45
        ? _dense
        : dn < 0.75
        ? _mid
        : dn < 0.92
        ? _light
        : _edge;
    return set[(n * set.length).floor()];
  }
  final cs = math.cos(c.ang), sn = math.sin(c.ang), r = c.r;
  if (r >= 1.6 && c.edge != 0) {
    return cs.abs() < 0.35
        ? (c.edge < 0 ? '(' : ')')
        : sn.abs() < 0.35
        ? '_'
        : cs * sn < 0
        ? '/'
        : '\\';
  }
  if (cs.abs() < 0.35) return r >= 1.6 ? '|!:|'[(n * 4).floor()] : '|';
  if (sn.abs() < 0.35) return n < 0.5 ? '_' : '-';
  return cs * sn < 0 ? '/' : '\\';
}

class TreeLayout {
  final List<Glyph> glyphs;

  /// Where the ground line sits, and the tree's horizontal middle, in logical pixels.
  final double groundY, centerX;

  /// Birth of the last glyph plus its decode time: the growth clock value at which everything is settled.
  final double done;
  const TreeLayout(this.glyphs, this.groundY, this.centerX, this.done);
}

/// Lays the tree out for a screen of [w] x [h] with a monospace cell of [cw] x [ch].
/// The whole tree shows (the desktop crops its right quarter), centered, with the ground
/// at [groundAt] of the height so the name fits below.
TreeLayout layoutTree(
  TreeShape shape, {
  required double w,
  required double h,
  required double cw,
  required double ch,
  double groundAt = 0.6,
}) {
  final box = shape.box, map = shape.map;
  final bw = box.x1 - box.x0 + 1;
  final above = sGround - box.y0 + 1;
  final u = math.min(w * 0.96 / bw, h * groundAt * 0.94 / above);
  final ox = w / 2 - (box.x0 + bw / 2) * u;
  final oy = h * groundAt - sGround * u;

  int rank(Cell c) => c.kind == CellKind.wood
      ? (c.r >= 1.6 ? 4 : 1)
      : c.kind == CellKind.leaf
      ? 2
      : 3;
  final groundRow = sGround + scale.round();
  final cols = (w / cw).ceil(), rows = (h / ch).ceil();
  var glyphs = <Glyph>[];

  for (var row = 0; row < rows; row++) {
    for (var col = 0; col < cols; col++) {
      final px = col * cw, py = row * ch;
      final gx0 = ((px - ox) / u).floor(), gx1 = ((px + cw - 0.01 - ox) / u).floor();
      final gy0 = ((py - oy) / u).floor(), gy1 = ((py + ch - 0.01 - oy) / u).floor();
      if (gx1 < 0 || gy1 < 0 || gx0 >= sw || gy0 >= sh) continue;
      Cell? best;
      for (var gx = math.max(0, gx0); gx <= math.min(sw - 1, gx1); gx++) {
        for (var gy = gy0; gy <= gy1; gy++) {
          final c = map[gx + gy * sw];
          if (c != null &&
              (c.kind != CellKind.root || c.y <= sGround + rootBand) &&
              (best == null || rank(c) > rank(best))) {
            best = c;
          }
        }
      }
      final n = hash(col, row);
      if (best != null) {
        var color = inkColor;
        double alpha;
        if (best.kind == CellKind.leaf) {
          final dn = best.dn;
          alpha = dn < 0.45
              ? 0.95
              : dn < 0.75
              ? 0.78
              : dn < 0.92
              ? 0.58
              : 0.4;
          color = n > 0.9
              ? amberColor
              : n > 0.84
              ? flameColor
              : inkColor;
        } else {
          alpha = best.kind == CellKind.root ? 0.85 - 0.3 * math.min(1.0, (best.y - sGround) / rootBand) : 0.92;
        }
        glyphs.add(
          Glyph(
            px,
            py,
            glyphFor(best, n),
            color,
            alpha,
            best.birth,
            best.kind == CellKind.leaf,
            n,
            best.kind == CellKind.root,
            col,
            row,
          ),
        );
      } else if (gy0 <= groundRow && gy1 >= groundRow) {
        final dist = ((px - ox) / u - scx).abs(); // ragged ground line reaching out from the trunk
        if (dist < (box.x1 - box.x0) * 0.62 && n > 0.25) {
          glyphs.add(
            Glyph(
              px,
              py,
              n > 0.85
                  ? '.'
                  : n > 0.7
                  ? ','
                  : '_',
              inkColor,
              0.22,
              dist * 0.9,
              false,
              n,
              false,
              col,
              row,
            ),
          );
        }
      }
    }
  }

  // Keep only root pieces connected to the trunk; deeper roots poking into the band would float.
  final roots = glyphs.where((g) => g.root).toList();
  if (roots.isNotEmpty) {
    final at = {for (final g in roots) '${g.col},${g.row}': g};
    final top = roots.map((g) => g.row).reduce(math.min);
    final cTrunk = (ox + scx * u) / cw;
    final seen = <Glyph>{};
    final stack = roots.where((g) => g.row <= top + 1 && (g.col - cTrunk).abs() < 14).toList();
    seen.addAll(stack);
    while (stack.isNotEmpty) {
      final g = stack.removeLast();
      for (var dc = -1; dc <= 1; dc++) {
        for (var dr = -1; dr <= 1; dr++) {
          final nb = at['${g.col + dc},${g.row + dr}'];
          if (nb != null && seen.add(nb)) stack.add(nb);
        }
      }
    }
    glyphs = glyphs.where((g) => !g.root || (seen.contains(g) && g.ch != '_' && g.ch != '-')).toList();
  }

  glyphs.sort((a, b) => a.birth.compareTo(b.birth));
  final done = glyphs.isEmpty ? 0.0 : glyphs.last.birth + decode;
  return TreeLayout(glyphs, h * groundAt, w / 2, done);
}
