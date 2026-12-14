import 'package:dio/dio.dart';
import 'package:halolang/core/network/api_client.dart';
import 'package:halolang/features/chat/domain/ai_response_report.dart';

class DioAiResponseReporter implements AiResponseReporter {
  const DioAiResponseReporter(this._api);

  final ApiClient _api;

  @override
  Future<void> report(String requestId, AiReportReason reason) async {
    try {
      final response = await _api.request(
        'POST',
        '/v1/ai-reports',
        data: {'requestId': requestId, 'reason': reason.name},
      );
      if (response.statusCode == 404) throw AiReportFailure.responseNotFound;
      if (response.statusCode != 202) throw AiReportFailure.unavailable;
    } on ApiAuthFailure {
      throw AiReportFailure.unavailable;
    } on DioException {
      throw AiReportFailure.unavailable;
    }
  }
}
