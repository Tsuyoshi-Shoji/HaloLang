import { CognitoAuth, type StorageAdapter } from 'amazon-cognito-identity-js';
import { SalesAdminAuth } from '../src/sales-admin-auth.js';

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error('管理画面の構成が不正です。');
  return found as T;
}

const login = element<HTMLElement>('login');
const challenge = element<HTMLElement>('challenge');
const management = element<HTMLElement>('management');
const message = element<HTMLElement>('message');
const username = element<HTMLInputElement>('username');
const password = element<HTMLInputElement>('password');
const challengeValue = element<HTMLInputElement>('challenge-value');
const challengeLabel = element<HTMLElement>('challenge-label');
const setupSecret = element<HTMLElement>('setup-secret');
const buttons = [...document.querySelectorAll('button')];
let auth: SalesAdminAuth;
let currentStep = '';
let currentState: { state: 'on' | 'off'; revision: string | null } | undefined;

class StateChangedError extends Error {}

function showStep(step: Awaited<ReturnType<SalesAdminAuth['signIn']>>): void {
  currentStep = step.kind;
  login.hidden = step.kind !== 'restart';
  challenge.hidden = step.kind === 'ready' || step.kind === 'restart';
  management.hidden = step.kind !== 'ready';
  challengeValue.value = '';
  setupSecret.textContent = '';
  if (step.kind === 'restart') {
    message.textContent = 'TOTP 登録後は、認証アプリのコードを使って再ログインしてください。';
  } else if (step.kind === 'password') {
    challengeLabel.textContent = '新しいパスワードを入力';
  } else if (step.kind === 'totp') {
    challengeLabel.textContent = '認証アプリのコードを入力';
  } else if (step.kind === 'setup') {
    challengeLabel.textContent = '認証アプリに秘密鍵を登録し、表示されたコードを入力';
    setupSecret.textContent = `秘密鍵: ${step.secret ?? ''}`;
  }
}

async function operation(task: () => Promise<void>): Promise<void> {
  for (const button of buttons) button.disabled = true;
  message.textContent = '';
  try {
    await task();
  } catch (error) {
    message.textContent = error instanceof StateChangedError
      ? '販売状態が変更されています。更新してから操作し直してください。'
      : '操作に失敗しました。認証・接続・設定を確認してください。';
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}

async function request(path: string, body?: {
  state: 'on' | 'off'; reason: string; expectedState: 'on' | 'off'; expectedRevision: string | null;
}): Promise<unknown> {
  const response = await fetch(`/proxy${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Authorization: `Bearer ${await auth.token()}`,
      'X-Halo-Admin': '1',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: 'no-store',
  });
  if (response.status === 409) throw new StateChangedError();
  if (!response.ok) throw new Error('管理 API の要求に失敗しました。');
  return response.json();
}

async function refresh(): Promise<void> {
  const state = await request('/v1/admin/sales');
  const audit = await request('/v1/admin/sales/audit');
  if (!state || typeof state !== 'object' || !('state' in state) ||
      (state.state !== 'on' && state.state !== 'off') ||
      !('revision' in state) || (state.revision !== null && typeof state.revision !== 'string') ||
      !audit || typeof audit !== 'object' || !('entries' in audit) || !Array.isArray(audit.entries)) {
    throw new Error('管理 API の応答が不正です。');
  }
  currentState = { state: state.state, revision: state.revision };
  element<HTMLElement>('state').textContent = state.state === 'on' ? '販売中' : '停止中';
  element<HTMLElement>('audit').textContent = JSON.stringify(audit.entries, null, 2);
}

element<HTMLButtonElement>('sign-in').onclick = () => void operation(async () => {
  const value = password.value;
  password.value = '';
  showStep(await auth.signIn(username.value, value));
  if (currentStep === 'ready') await refresh();
});
element<HTMLButtonElement>('confirm').onclick = () => void operation(async () => {
  const value = challengeValue.value;
  challengeValue.value = '';
  showStep(await auth.confirm(value));
  if (currentStep === 'ready') await refresh();
});
element<HTMLButtonElement>('refresh').onclick = () => void operation(refresh);
element<HTMLButtonElement>('sign-out').onclick = () => void operation(async () => {
  await auth.signOut();
  currentState = undefined;
  management.hidden = true;
  challenge.hidden = true;
  login.hidden = false;
});
for (const state of ['on', 'off'] as const) {
  element<HTMLButtonElement>(state === 'on' ? 'open' : 'stop').onclick = () => void operation(async () => {
    const label = state === 'on' ? '開始' : '停止';
    if (!window.confirm(`販売を${label}します。よろしいですか？`)) return;
    if (!currentState) throw new Error('販売状態を更新してください。');
    const reason = element<HTMLSelectElement>('reason').value;
    const expected = currentState;
    currentState = undefined;
    await request('/v1/admin/sales', {
      state, reason, expectedState: expected.state, expectedRevision: expected.revision,
    });
    await refresh();
  });
}

void operation(async () => {
  const response = await fetch('/config', { cache: 'no-store' });
  if (!response.ok) throw new Error('管理画面の設定を取得できません。');
  const config: unknown = await response.json();
  if (!config || typeof config !== 'object' || !('userPoolId' in config) ||
      !('clientId' in config) || typeof config.userPoolId !== 'string' ||
      typeof config.clientId !== 'string') throw new Error('管理画面の設定が不正です。');
  const values = new Map<string, string>();
  const storage: StorageAdapter = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => { values.set(key, value); },
    removeItem: async (key) => { values.delete(key); },
  };
  auth = new SalesAdminAuth(new CognitoAuth({
    userPoolId: config.userPoolId, clientId: config.clientId, tokenStorage: storage,
    refreshStrategy: 'strict',
  }, storage, false));
});
