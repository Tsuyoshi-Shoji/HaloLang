import 'package:url_launcher/url_launcher.dart';

Future<bool> openExternalContactForm(
  String address, {
  Future<bool> Function(Uri)? launch,
}) async {
  final uri = Uri.tryParse(address);
  if (uri == null ||
      uri.scheme != 'https' ||
      uri.host.isEmpty ||
      uri.userInfo.isNotEmpty ||
      uri.hasQuery ||
      uri.hasFragment) {
    return false;
  }
  return (launch ?? _launch)(uri);
}

Future<bool> _launch(Uri uri) =>
    launchUrl(uri, mode: LaunchMode.externalApplication);
