/* global document, HTMLFormElement, HTMLElement, HTMLSelectElement, HTMLInputElement, HTMLButtonElement, HTMLFieldSetElement, FormData, crypto, fetch, AbortSignal */
(() => {
  const form = document.querySelector('#contact-form');
  if (!(form instanceof HTMLFormElement)) return;
  const status = document.querySelector('#contact-status');
  const category = form.elements.namedItem('category');
  const replyTo = form.elements.namedItem('replyTo');
  const code = form.elements.namedItem('requestCode');
  const submit = form.querySelector('button[type="submit"]');
  const fieldset = form.querySelector('fieldset');
  if (!(status instanceof HTMLElement) || !(category instanceof HTMLSelectElement) ||
      !(replyTo instanceof HTMLInputElement) || !(code instanceof HTMLInputElement) ||
      !(submit instanceof HTMLButtonElement) || !(fieldset instanceof HTMLFieldSetElement)) return;

  const unavailable = status.textContent;
  const origin = form.dataset.apiOrigin;
  if (!origin || typeof globalThis.crypto?.randomUUID !== 'function' ||
      typeof globalThis.AbortSignal?.timeout !== 'function' || typeof fetch !== 'function') return;
  let lastInput = '';
  let key = '';
  category.addEventListener('change', () => {
    replyTo.required = category.value === 'privacy_request' || category.value === 'seller_disclosure';
    code.disabled = category.value !== 'privacy_request';
    if (code.disabled) code.value = '';
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (fieldset.disabled) return;
    const data = new FormData(form);
    const body = JSON.stringify({
      category: data.get('category'),
      message: String(data.get('message') ?? '').trim(),
      replyTo: String(data.get('replyTo') ?? '').trim() || null,
      requestCode: category.value === 'privacy_request' ? (String(data.get('requestCode') ?? '').trim() || null) : null,
      locale: 'ja',
    });
    if (body !== lastInput) {
      lastInput = body;
      key = crypto.randomUUID();
    }
    submit.disabled = true;
    fieldset.disabled = true;
    status.textContent = '送信中です。';
    try {
      const result = await fetch(`${origin}/v1/public/contact`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key },
        body,
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(15000),
      });
      if (result.status === 202) {
        const accepted = await result.json();
        if (typeof accepted.caseNumber !== 'string' ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accepted.caseNumber)) {
          throw new Error('invalid response');
        }
        status.textContent = `受け付けました。受付番号：${accepted.caseNumber}。受付は解決を意味しません。`;
        form.reset();
        code.disabled = true;
        replyTo.required = false;
        lastInput = '';
        key = '';
      } else if ([404, 503].includes(result.status)) {
        status.textContent = unavailable;
      } else if (result.status === 429 || result.status === 403) {
        status.textContent = '送信が制限されています。時間を置いて再送してください。';
      } else if (result.status === 400 || result.status === 413) {
        status.textContent = '入力内容を確認してください。';
      } else if (result.status === 409) {
        status.textContent = '送信内容が競合しました。画面を開き直してください。';
      } else {
        status.textContent = '送信できませんでした。内容を変えずに再送してください。';
      }
    } catch {
      status.textContent = '通信結果を確認できませんでした。内容を変えずに再送してください。';
    } finally {
      submit.disabled = false;
      fieldset.disabled = false;
    }
  });
  // 初期化失敗時にブラウザー標準のフォーム送信へ切り替わらないようにする。
  status.textContent = '';
  fieldset.disabled = false;
})();
