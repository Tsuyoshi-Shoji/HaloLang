import 'dart:developer' as developer;

import 'package:flutter/foundation.dart';

abstract final class AppLogger {
  static void warning(String event) {
    if (kDebugMode) {
      developer.log(event, name: 'HaloLang', level: 900);
    }
  }
}
