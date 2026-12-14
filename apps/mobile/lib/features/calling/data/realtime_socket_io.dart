import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:web_socket_channel/io.dart';
import 'package:web_socket_channel/web_socket_channel.dart';

WebSocketChannel connectRealtimeSocket(
  Uri uri, {
  required String localCaBase64,
}) {
  if (!kDebugMode || localCaBase64.isEmpty) {
    return IOWebSocketChannel.connect(uri);
  }
  if (uri.scheme != 'wss' ||
      (uri.host != 'localhost' && uri.host != '127.0.0.1')) {
    throw ArgumentError('A local call CA requires a WSS localhost URL.');
  }
  final bytes = base64.decode(localCaBase64);
  final certificate = base64.encode(bytes);
  final pem =
      '-----BEGIN CERTIFICATE-----\n$certificate\n'
      '-----END CERTIFICATE-----\n';
  final context = SecurityContext(withTrustedRoots: false)
    ..setTrustedCertificatesBytes(Platform.isIOS ? bytes : utf8.encode(pem));
  return IOWebSocketChannel.connect(
    uri,
    customClient: HttpClient(context: context),
  );
}
