import { Readable, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createApiRuntime } from './integrations/api-runtime.js';
import type { ApiRequest } from './handlers/chat-api.js';

interface RestApiEvent {
  readonly path?: string;
  readonly httpMethod?: string;
  readonly headers?: Record<string, string | undefined>;
  readonly body?: string | null;
  readonly queryStringParameters?: Record<string, string | undefined> | null;
  readonly isBase64Encoded?: boolean;
  readonly requestContext?: {
    readonly identity?: {
      readonly sourceIp?: string;
    };
  };
}

declare const awslambda: {
  readonly HttpResponseStream: {
    from(
      responseStream: Writable,
      metadata: {
        readonly statusCode: number;
        readonly headers: Readonly<Record<string, string>>;
      },
    ): Writable;
  };
  streamifyResponse(
    handler: (
      event: RestApiEvent,
      responseStream: Writable,
    ) => Promise<void>,
  ): (event: RestApiEvent, responseStream: Writable) => Promise<void>;
};

const apiPromise = createApiRuntime();

export const handler = awslambda.streamifyResponse(
  async (event, responseStream) => {
    // 認証は api.handle() が Authorization ヘッダーの匿名端末トークンで行う。
    const { api } = await apiPromise;
    const request: ApiRequest = {
      method: event.httpMethod ?? '',
      path: event.path ?? '/',
      headers: event.headers ?? {},
      body:
        event.isBase64Encoded && event.body
          ? Buffer.from(event.body, 'base64').toString('utf8')
          : (event.body ?? ''),
      sourceIp: event.requestContext?.identity?.sourceIp ?? '',
      ...(event.queryStringParameters ? { query: event.queryStringParameters } : {}),
    };
    const result = await api.handle(request);
    const output = awslambda.HttpResponseStream.from(responseStream, {
      statusCode: result.statusCode,
      headers: result.headers,
    });

    await pipeline(
      Readable.from(typeof result.body === 'string' ? [result.body] : result.body),
      output,
    );
  },
);
