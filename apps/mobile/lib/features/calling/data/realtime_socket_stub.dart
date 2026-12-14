import 'package:web_socket_channel/web_socket_channel.dart';

WebSocketChannel connectRealtimeSocket(
  Uri uri, {
  required String localCaBase64,
}) => throw UnsupportedError(
  'Realtime calls are not supported on this platform.',
);
