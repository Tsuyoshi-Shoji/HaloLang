import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';

async function mount(apiOrigin) {
  class Element { textContent = ''; }
  class Input extends Element { value = ''; disabled = false; required = false; }
  class Select extends Input { addEventListener() {} }
  class Button extends Element { disabled = false; }
  class Fieldset extends Element { disabled = true; }
  class Form extends Element {
    dataset = { apiOrigin };
    elements = { namedItem: (name) => ({ category, replyTo, requestCode })[name] };
    querySelector = (selector) => selector === 'fieldset' ? fieldset : button;
    addEventListener = (_name, listener) => { this.submit = listener; };
    reset() {}
  }
  const category = new Select();
  category.value = 'privacy_request';
  const replyTo = new Input();
  replyTo.value = 'user@example.com';
  const requestCode = new Input();
  requestCode.value = 'x'.repeat(43);
  const button = new Button();
  const fieldset = new Fieldset();
  const status = new Element();
  status.textContent = '公開メールアドレスにご相談ください。';
  const form = new Form();
  const requests = [];
  let counter = 0;
  const source = await readFile(new URL('../contact-form.js', import.meta.url), 'utf8');
  runInNewContext(source, {
    document: { querySelector: (selector) => selector === '#contact-form' ? form : status },
    HTMLFormElement: Form, HTMLElement: Element, HTMLSelectElement: Select,
    HTMLInputElement: Input, HTMLButtonElement: Button, HTMLFieldSetElement: Fieldset,
    FormData: class {
      get(name) {
        return ({ category: category.value, replyTo: replyTo.value, requestCode: requestCode.value, message: '相談' })[name];
      }
    },
    crypto: { randomUUID: () => `key-${++counter}` },
    AbortSignal: { timeout: (ms) => ({ ms }) },
    fetch: async (url, options) => {
      requests.push({ url, options });
      if (requests.length === 1) throw new Error('network');
      if (requests.length === 3) return { status: 503 };
      return {
        status: 202,
        json: async () => ({ caseNumber: 'd570796b-92c7-41e6-bf13-386ad481278e' }),
      };
    },
  });
  return { form, requests, status, fieldset };
}

test('受付先未設定時は入力を無効にして代替案内を残す', async () => {
  const { form, requests, status, fieldset } = await mount('');
  assert.equal(fieldset.disabled, true);
  assert.equal(form.submit, undefined);
  assert.equal(requests.length, 0);
  assert.match(status.textContent, /公開メール/);
});

test('通信結果不明後は同じキーで再送し、受付番号だけを表示する', async () => {
  const { form, requests, status, fieldset } = await mount('https://api.example.com');
  assert.equal(fieldset.disabled, false);
  assert.equal(status.textContent, '');
  await form.submit({ preventDefault() {} });
  assert.match(status.textContent, /通信結果を確認できません/);
  await form.submit({ preventDefault() {} });
  assert.equal(requests[0].options.headers['idempotency-key'], requests[1].options.headers['idempotency-key']);
  assert.equal(requests[0].options.credentials, 'omit');
  assert.equal(requests[0].options.redirect, 'error');
  assert.equal(requests[0].options.signal.ms, 15000);
  assert.match(status.textContent, /d570796b-92c7-41e6-bf13-386ad481278e/);
  assert.doesNotMatch(status.textContent, /user@example.com|相談|xxxxxxxx/);
  await form.submit({ preventDefault() {} });
  assert.match(status.textContent, /公開メール/);
  assert.equal(fieldset.disabled, false);
});
