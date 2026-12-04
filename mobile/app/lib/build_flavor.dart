import 'package:flutter/services.dart' show appFlavor;

/// True in the Google Play build (`--flavor play`). That build ships without the
/// permissions Play restricts, so the features behind them are hidden: direct
/// SMS and calls (compose/dial still work), all-files and media-library search, the floating
/// bubble, and location-based triggers. The full build keeps all of them.
bool get isPlayBuild => appFlavor == 'play';
