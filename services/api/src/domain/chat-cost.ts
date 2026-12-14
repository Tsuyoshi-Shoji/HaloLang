import { errors } from './api-error.js';

export const MAX_CHAT_OUTPUT_TOKENS = 512;
export const FREE_CHAT_MONTHLY_MICROYEN = 15_000_000;

export interface ChatCostCalibration {
  readonly model: string;
  readonly inputMicroyenPerByte: number;
  readonly outputMicroyenPerToken: number;
  readonly overheadMicroyen: number;
}

export function readChatCostCalibration(value?: string): ChatCostCalibration | undefined {
  const match = /^([a-zA-Z0-9._-]+):([1-9]\d*):([1-9]\d*):(0|[1-9]\d*)$/.exec(value ?? '');
  if (!match) return undefined;
  const [, model, input, output, overhead] = match;
  if (!model || ![input, output, overhead].every((rate) => Number.isSafeInteger(Number(rate)))) return undefined;
  return {
    model,
    inputMicroyenPerByte: Number(input),
    outputMicroyenPerToken: Number(output),
    overheadMicroyen: Number(overhead),
  };
}

export function estimateChatMicroyen(
  calibration: ChatCostCalibration | undefined,
  model: string,
  instructions: string,
  messages: readonly { role: string; content: string }[],
): number {
  if (!calibration || calibration.model !== model) throw errors.unavailable();
  const bytes = Buffer.byteLength(JSON.stringify({ instructions, input: messages }), 'utf8');
  const estimate = bytes * calibration.inputMicroyenPerByte +
    MAX_CHAT_OUTPUT_TOKENS * calibration.outputMicroyenPerToken + calibration.overheadMicroyen;
  if (!Number.isSafeInteger(estimate) || estimate <= 0) throw errors.unavailable();
  return estimate;
}
