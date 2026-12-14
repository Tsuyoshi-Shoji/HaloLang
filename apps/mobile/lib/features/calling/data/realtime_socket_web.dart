import 'package:web_socket_channel/web_socket_channel.dart';

WebSocketChannel connectRealtimeSocket(
  Uri uri, {
  required String localCaBase64,
}) => WebSocketChannel.connect(uri);
