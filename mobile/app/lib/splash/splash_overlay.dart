import 'dart:async';
import 'dart:ui' as ui;

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'ascii_tree_painter.dart';
import 'ascii_tree_shape.dart';

/// Growth and hold, then fade, in seconds. The whole splash stays around 2 s and a tap skips to the fade.
const double _grow = 1.3, _holdUntil = 1.6, _fadeFor = 0.4, _skipFade = 0.2;

/// When the app underneath is built: once nothing moves any more (the last letter lands at ~1.35 s), so
/// the hitch of building it falls on a still screen instead of freezing the growth half way.
const double _mountChildAt = 1.4;
const String _treeFont = 'JetBrainsMono';

/// Cold-start splash: the ASCII Yggdrasil growing over the dark boot background, with the
/// app's name. It sits above [child] (the whole app, built behind it near the end), so its first frame
/// is not held back by the app: it fades out on its own, or at a tap, once the app has drawn.
/// Shown once per process.
class ColdStartSplash extends StatefulWidget {
  const ColdStartSplash({super.key, required this.child, this.enabled = true, this.ready});

  final Widget child;

  /// The app is not built before this completes (the saved theme being read), even if the splash asks.
  final Future<void>? ready;
  final bool enabled;

  /// Set when the splash has been shown in this process, so a rebuild or a new route never replays it.
  static bool shown = false;

  @override
  State<ColdStartSplash> createState() => _ColdStartSplashState();
}

class _ColdStartSplashState extends State<ColdStartSplash> {
  late bool _visible = widget.enabled && !ColdStartSplash.shown;

  late bool _childMounted = !_visible;
  bool _childWanted = false, _readyDone = true;

  /// True once the app has been drawn: only then does the splash fade, so it never fades onto a blank screen
  /// or hitches while fading.
  final ValueNotifier<bool> _childRendered = ValueNotifier(false);

  @override
  void initState() {
    super.initState();
    if (!_visible) return;
    ColdStartSplash.shown = true;
    final ready = widget.ready;
    if (ready != null) {
      _readyDone = false;
      ready.whenComplete(() {
        _readyDone = true;
        _mountChild();
      });
    }
  }

  void _mountChild() {
    if (!_childWanted || !_readyDone || _childMounted || !mounted) return;
    setState(() => _childMounted = true);
    WidgetsBinding.instance.addPostFrameCallback((_) => _childRendered.value = true);
  }

  @override
  void dispose() {
    _childRendered.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // This sits above MaterialApp, so it brings its own Directionality. The child keeps its place in
    // the Stack when the overlay goes, so its state survives.
    return Directionality(
      textDirection: TextDirection.ltr,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (_childMounted) widget.child else const SizedBox.shrink(),
          if (_visible)
            Positioned.fill(
              child: _SplashLayer(
                childRendered: _childRendered,
                onMountChild: () {
                  _childWanted = true;
                  _mountChild();
                },
                onDone: () => setState(() {
                  _childMounted = true;
                  _visible = false;
                }),
              ),
            ),
        ],
      ),
    );
  }
}

TreeShape? _shape;

class _SplashLayer extends StatefulWidget {
  const _SplashLayer({required this.childRendered, required this.onMountChild, required this.onDone});

  final ValueListenable<bool> childRendered;

  /// Asked once, when nothing moves any more, to build the app underneath.
  final VoidCallback onMountChild;
  final VoidCallback onDone;

  @override
  State<_SplashLayer> createState() => _SplashLayerState();
}

class _SplashLayerState extends State<_SplashLayer> with TickerProviderStateMixin {
  /// Growth and hold: 0 to [_holdUntil] seconds.
  late final AnimationController _clock = AnimationController(
    vsync: this,
    duration: Duration(milliseconds: (_holdUntil * 1000).round()),
  );

  /// The fade-out, started only when the growth is over and the app is drawn.
  late final AnimationController _fade = AnimationController(
    vsync: this,
    duration: Duration(milliseconds: (_fadeFor * 1000).round()),
  );
  AsciiTreeController? _tree;
  Size? _size;
  bool _reduced = false, _mountAsked = false, _growthDone = false, _skipped = false;
  Timer? _reducedTimer, _reducedMount;

  double get _t => _clock.value * _holdUntil;

  @override
  void initState() {
    super.initState();
    _clock.addListener(_onTick);
    _clock.addStatusListener((s) {
      if (s == AnimationStatus.completed) _growthOver();
    });
    _fade.addStatusListener((s) {
      if (s == AnimationStatus.completed) widget.onDone();
    });
    widget.childRendered.addListener(_tryFade);
  }

  void _mountChild() {
    if (_mountAsked) return;
    _mountAsked = true;
    widget.onMountChild();
  }

  void _growthOver() {
    _growthDone = true;
    _mountChild();
    _tryFade();
  }

  void _tryFade() {
    if (!_growthDone || !widget.childRendered.value || _fade.isAnimating || _fade.value > 0) return;
    if (_reduced) {
      widget.onDone();
      return;
    }
    if (_skipped) _fade.duration = Duration(milliseconds: (_skipFade * 1000).round());
    _fade.forward();
  }

  void _onTick() {
    if (_t >= _mountChildAt) _mountChild();
    final tree = _tree;
    if (tree == null) return;
    tree.update((_t / _grow).clamp(0.0, 1.0) * tree.layout.done, _t);
  }

  void _prepare(Size size, bool reduced) {
    if (_size == size && _reduced == reduced) return;
    _size = size;
    _reduced = reduced;
    _tree?.dispose();
    final cw = measureCell(_treeFont);
    final layout = layoutTree(_shape ??= buildShape(), w: size.width, h: size.height, cw: cw, ch: treeFontPx * 1.08);
    _tree = AsciiTreeController(
      layout: layout,
      cw: cw,
      ch: treeFontPx * 1.08,
      fontFamily: _treeFont,
      reducedMotion: reduced,
    );
    if (reduced) {
      // "Reduce animations": the grown tree, held briefly, then gone.
      _clock.stop();
      _reducedTimer?.cancel();
      _reducedMount?.cancel();
      _reducedTimer = Timer(const Duration(milliseconds: 700), _growthOver);
      _reducedMount = Timer(const Duration(milliseconds: 150), _mountChild);
    } else {
      // Started after this frame: starting an animation while building would rebuild its listeners mid-build.
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && !_clock.isAnimating && _clock.value == 0) _clock.forward();
      });
    }
  }

  void _skip() {
    _skipped = true;
    _mountChild();
    if (_reduced) {
      _growthOver();
    } else if (_clock.value < 1) {
      _clock.value = 1; // straight to the end of the hold: the fade follows once the app is drawn
    }
  }

  @override
  void dispose() {
    _reducedTimer?.cancel();
    _reducedMount?.cancel();
    widget.childRendered.removeListener(_tryFade);
    _clock.dispose();
    _fade.dispose();
    _tree?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final reduced = MediaQuery.of(context).disableAnimations;
    return Semantics(
      label: 'Yggdrasil',
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: _skip,
        child: LayoutBuilder(
          builder: (context, constraints) {
            final size = constraints.biggest;
            if (size.isEmpty) return const ColoredBox(color: splashNight);
            _prepare(size, reduced);
            final tree = _tree!;
            return AnnotatedRegion<SystemUiOverlayStyle>(
              value: SystemUiOverlayStyle.light.copyWith(statusBarColor: Colors.transparent),
              child: AnimatedBuilder(
                animation: Listenable.merge([_clock, _fade]),
                builder: (context, _) {
                  final t = _t;
                  final fade = reduced ? 1.0 : 1 - _fade.value;
                  return Opacity(
                    opacity: fade,
                    child: ColoredBox(
                      color: splashNight,
                      child: Stack(
                        children: [
                          Positioned.fill(
                            child: RepaintBoundary(
                              child: ExcludeSemantics(child: CustomPaint(painter: AsciiTreePainter(tree))),
                            ),
                          ),
                          Positioned(
                            left: 0,
                            right: 0,
                            top: tree.layout.groundY + size.height * 0.12,
                            child: _Wordmark(seconds: reduced ? 99 : t),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
            );
          },
        ),
      ),
    );
  }
}

/// "YggdrasilOS" as the desktop boot shows it: thin letters that come in one by one out of a blur, "OS" in
/// the flame color. The desktop's pace (110 ms a letter, 1.1 s each) is halved to fit the splash.
class _Wordmark extends StatelessWidget {
  const _Wordmark({required this.seconds});
  final double seconds;

  static const String _word = 'Yggdrasil';
  static const double _start = 0.25, _stagger = 0.055, _each = 0.55, _size = 44;
  static const Color _flame = Color(0xFFD97757);

  Widget _letter(String c, int i, {required bool os}) {
    final p = Curves.ease.transform(((seconds - _start - i * _stagger) / _each).clamp(0.0, 1.0));
    final text = Text(
      c,
      style: TextStyle(
        fontFamily: 'Inter',
        fontSize: _size,
        fontWeight: os ? FontWeight.w300 : FontWeight.w200,
        letterSpacing: 0.44,
        height: 1,
        color: os ? _flame : splashBone,
        decoration: TextDecoration.none,
      ),
    );
    if (p >= 1) return text;
    return Opacity(
      opacity: p,
      child: Transform.translate(
        offset: Offset(0, 6 * (1 - p)),
        child: ImageFiltered(
          imageFilter: ui.ImageFilter.blur(sigmaX: 10 * (1 - p), sigmaY: 10 * (1 - p)),
          child: text,
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'YggdrasilOS',
      // Scaled down on a narrow screen or with a huge system font, never cut.
      child: ExcludeSemantics(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Row(
              key: const Key('splash-wordmark'),
              mainAxisSize: MainAxisSize.min,
              children: [
                for (var i = 0; i < _word.length; i++) _letter(_word[i], i, os: false),
                for (var j = 0; j < 2; j++) _letter('OS'[j], _word.length + j, os: true),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
