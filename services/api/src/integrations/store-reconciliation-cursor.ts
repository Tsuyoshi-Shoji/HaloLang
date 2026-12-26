import { errors } from '../domain/api-error.js';

type Key = { readonly pk: string; readonly sk: string };

export interface ReconciliationCursorState {
  readonly version: 1;
  readonly current: Key;
  readonly anchor: Key;
  readonly power: number;
  readonly length: number;
}

const maxCursorBytes = 8 * 1024;
const maxPower = 2 ** 52;

function isKey(value: unknown): value is Key {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 2 || !('pk' in value) || !('sk' in value) ||
      typeof value.pk !== 'string' || typeof value.sk !== 'string') return false;
  return [value.pk, value.sk].every((part, index) =>
    part.length > 0 && Buffer.byteLength(part, 'utf8') <= (index === 0 ? 2048 : 1024) &&
    Buffer.from(part, 'utf8').toString('utf8') === part);
}

function isState(value: unknown): value is ReconciliationCursorState {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== 5 ||
      Object.keys(value).some((key) => !['version', 'current', 'anchor', 'power', 'length'].includes(key)) ||
      !('version' in value) || value.version !== 1 ||
      !('current' in value) || !isKey(value.current) ||
      !('anchor' in value) || !isKey(value.anchor) ||
      !('power' in value) || typeof value.power !== 'number' ||
      !Number.isSafeInteger(value.power) || value.power < 1 || value.power > maxPower ||
      !Number.isInteger(Math.log2(value.power)) ||
      !('length' in value) || typeof value.length !== 'number' ||
      !Number.isSafeInteger(value.length) || value.length < 0 || value.length >= value.power) {
    return false;
  }
  return true;
}

function sameKey(first: Key, second: Key): boolean {
  return first.pk === second.pk && first.sk === second.sk;
}

export function decodeReconciliationCursor(plaintext: unknown): ReconciliationCursorState {
  if (typeof plaintext !== 'string' || Buffer.byteLength(plaintext, 'utf8') > maxCursorBytes) {
    throw errors.validation();
  }
  let state: unknown;
  try {
    state = JSON.parse(plaintext);
  } catch {
    throw errors.validation();
  }
  if (isKey(state)) {
    return { version: 1, current: state, anchor: state, power: 1, length: 0 };
  }
  if (!isState(state)) throw errors.validation();
  return {
    version: 1,
    current: { pk: state.current.pk, sk: state.current.sk },
    anchor: { pk: state.anchor.pk, sk: state.anchor.sk },
    power: state.power,
    length: state.length,
  };
}

export function advanceReconciliationCursor(
  state: ReconciliationCursorState | undefined,
  next: unknown,
): string | undefined {
  if (state !== undefined && !isState(state)) throw errors.unavailable();
  if (next === undefined ||
      (next !== null && typeof next === 'object' && !Array.isArray(next) && Object.keys(next).length === 0)) {
    return undefined;
  }
  if (!isKey(next)) throw errors.unavailable();

  let nextState: ReconciliationCursorState;
  if (!state) {
    nextState = { version: 1, current: next, anchor: next, power: 1, length: 0 };
  } else {
    if (sameKey(state.anchor, next)) throw errors.unavailable();
    let power = state.power;
    let length = state.length + 1;
    let anchor = state.anchor;
    if (length === power) {
      if (power >= maxPower) throw errors.unavailable();
      anchor = next;
      power *= 2;
      length = 0;
    }
    nextState = { version: 1, current: next, anchor, power, length };
  }

  const plaintext = JSON.stringify(nextState);
  if (Buffer.byteLength(plaintext, 'utf8') > maxCursorBytes) throw errors.unavailable();
  return plaintext;
}
