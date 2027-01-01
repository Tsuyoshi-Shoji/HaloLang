import { readFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import console from 'node:console';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { URL, fileURLToPath } from 'node:url';
import { localeOrder, locales } from '../content.mjs';

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, '../../..');
const draftMarkers =
  /草案|未承認|開発検証用|一般公開用ではありません|Draft|unapproved|development testing|not a public-release|未经批准|仅供开发测试|초안|미승인|개발 테스트 전용/i;
const unresolvedMarkers =
  /未確定|準備中|確認中|公開前に確認|未実装|未検証|未完了|not been confirmed|not confirmed|not yet confirmed|will confirm|pending review|under legal review|not configured|not complete|not finalized|not implemented|not tested|not verified|must be (?:added|confirmed)|尚未确定|尚未确认|尚待确认|尚未配置|尚未完成|尚未实现|尚未测试|未核验|仍在法律审核|正式发布前.*确认|확정되지 않았|확인 중|검토 중|설정되지 않았|완료되지 않았|미구현|미검증|공개 전에 확인/i;

// メール専用版の原本では旧フォームの受付案内を残さない。公開前の目視照合も行う。
const contactFormMarkers =
  /(?<!プラット)フォーム|\b(?:contact|public|web|support|request|inquiry|online|submission)[\s-]*forms?\b|\bforms?\s+or\s+e-?mails?\b|表单|表單|(?:문의|공개|웹|요청|접수)\s*(?:양식|폼)|양식이나\s*(?:이)?메일|\/v1\/(?:public\/contact|privacy-request-(?:codes|confirmations))\b/iu;

// 請求コードの送付禁止は許容し、旧方式の発行・照合案内だけを検出する。
const issuedCodeMarkers =
  /アプリで発行した請求コード|\bin-app request code\b|\brequest code issued by the app\b|앱에서\s*발급한\s*요청\s*코드|应用发出的请求代码/iu;

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isValidContactFormUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      url.search === '' &&
      url.hash === ''
    );
  } catch {
    return false;
  }
}

function isValidContactOrigin(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === '' &&
      url.pathname === '/' && url.search === '' && url.hash === '';
  } catch {
    return false;
  }
}

function hasControlCharacter(value, maxCode) {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= maxCode || code === 0x7f) return true;
  }
  return false;
}

function isValidPublicEmail(value) {
  if (typeof value !== 'string' || value.length > 254 || hasControlCharacter(value, 0x20)) {
    return false;
  }
  const [local, ...domainParts] = value.split('@');
  if (!local || local.length > 64 || domainParts.length !== 1 ||
      local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const domain = domainParts[0];
  return /^[A-Za-z0-9.!$'*+^_`{|}~-]+$/.test(local) &&
    domain.length <= 253 &&
    domain.split('.').length >= 2 &&
    domain.split('.').every((label) =>
      label.length > 0 && label.length <= 63 &&
      /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label),
    );
}

function isValidOperatorName(value) {
  return typeof value === 'string' && value.trim().length > 0 &&
    value.trim().length <= 100 && !hasControlCharacter(value, 0x1f);
}

function operatorInformation(locale, operatorPublicName) {
  return isValidOperatorName(operatorPublicName)
    ? `${locale.operator}：${escapeHtml(operatorPublicName.trim())}`
    : locale.operatorPending;
}

function publicEmailLink(locale, publicSupportEmail) {
  if (!isValidPublicEmail(publicSupportEmail)) return '';
  const email = escapeHtml(publicSupportEmail);
  return `<p>${escapeHtml(locale.supportEmailLabel)}: <a href="mailto:${email}">${email}</a></p>`;
}

function linkList(locale, page) {
  const pages = [
    ['privacy', locale.privacy],
    ['website-privacy', locale.websitePrivacy],
    ['terms', locale.terms],
    ['commerce', locale.commerce],
    ['deletion', locale.deletion],
    ['support', locale.support],
  ];
  return `<ul class="page-list">${pages
    .map(
      ([key, label]) =>
        `<li><a href="${page === 'home' ? './' : '../'}${key}/index.html">${escapeHtml(label)}</a></li>`,
    )
    .join('')}</ul>`;
}

function languageLinks(page) {
  const prefix = page === 'home' ? '../' : '../../';
  return `<nav aria-label="Language"><ul class="language-list">${localeOrder
    .map(
      (code) =>
        `<li><a href="${prefix}${code}/${page === 'home' ? 'index.html' : `${page === 'contact' && code !== 'ja' ? 'support' : page}/index.html`}">${escapeHtml(locales[code].name)}</a></li>`,
    )
    .join('')}</ul></nav>`;
}

function renderDocumentPage({
  locale,
  localeCode,
  page,
  title,
  content,
  preview,
  operatorPublicName,
}) {
  const depth = page === 'home' ? '../' : '../../';
  const links = linkList(locale, page);
  const languageMenu = languageLinks(page);
  const draftNotice = preview
    ? `<aside class="notice" role="status">${escapeHtml(locale.draft)}</aside>`
    : '';
  return `<!doctype html>
<html lang="${escapeHtml(locale.htmlLang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeHtml(title)} — HaloLang">
  <title>${escapeHtml(title)} — HaloLang</title>
  <link rel="stylesheet" href="${depth}site.css">
</head>
<body>
  <header><div class="shell"><a href="${depth}${localeCode}/index.html">HaloLang</a></div></header>
  <main class="shell">
    ${draftNotice}
    <h1>${escapeHtml(title)}</h1>
    ${content}
    <section aria-labelledby="pages-heading">
      <h2 id="pages-heading">${escapeHtml(locale.homeLinks)}</h2>
      ${links}
    </section>
    <section aria-labelledby="languages-heading">
      <h2 id="languages-heading">Language / 言語</h2>
      ${languageMenu}
    </section>
  </main>
  <footer><div class="shell"><p>${operatorInformation(locale, operatorPublicName)}</p></div></footer>
</body>
</html>
`;
}

function renderRootPage({ preview, operatorPublicName }) {
  const draftNotice = preview
    ? `<aside class="notice" role="status">Development preview. Draft documents only; do not submit this site to an app store.</aside>`
    : '';
  const languageItems = localeOrder
    .map(
      (code) =>
        `<li><a href="./${code}/index.html" lang="${escapeHtml(locales[code].htmlLang)}">${escapeHtml(locales[code].name)}</a></li>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="HaloLang terms, privacy, data deletion, and contact">
  <title>HaloLang public information</title>
  <link rel="stylesheet" href="./site.css">
</head>
<body>
  <header><div class="shell"><strong>HaloLang</strong></div></header>
  <main class="shell">
    ${draftNotice}
    <h1>HaloLang public information</h1>
    <ul class="language-list">${languageItems}</ul>
  </main>
  <footer><div class="shell"><p>${operatorInformation(locales.en, operatorPublicName)}</p></div></footer>
</body>
</html>
`;
}

function homeContent(locale) {
  return `<p>${escapeHtml(locale.homeIntro)}</p>`;
}

function legalContent(text) {
  return `<article class="card"><pre class="legal-text">${escapeHtml(text)}</pre></article>`;
}

function emailInstructions(locale, publicSupportEmail) {
  return `<p>${escapeHtml(locale.emailOnly)}</p>
    ${publicEmailLink(locale, publicSupportEmail)}`;
}

function emailContent(locale, publicSupportEmail) {
  return `${emailInstructions(locale, publicSupportEmail)}
    <p>${escapeHtml(locale.contactDisclosure)}</p>`;
}

function deletionContent(locale, formUrl, publicSupportEmail) {
  const contact = formUrl
    ? `<p>${escapeHtml(locale.dataServer)}</p>
       <p><a class="button-link" href="${escapeHtml(formUrl)}">${escapeHtml(locale.dataForm)}</a></p>
       ${publicEmailLink(locale, publicSupportEmail)}`
    : emailContent(locale, publicSupportEmail);
  return `<p>${escapeHtml(locale.dataIntro)}</p>
    <section class="card"><p>${escapeHtml(locale.dataLocal)}</p>${contact}
    <p>${escapeHtml(locale.dataSubscription)}</p></section>`;
}

function supportContent(formUrl, locale, publicSupportEmail) {
  if (!formUrl) return emailContent(locale, publicSupportEmail);
  return `<p>問い合わせフォーム・案内・返信は日本語のみです。 / The form and replies are in Japanese only.</p>
    <p><a class="button-link" href="${escapeHtml(formUrl)}">問い合わせフォーム / Contact form</a></p>
    ${publicEmailLink(locale, publicSupportEmail)}`;
}

function contactContent(origin, locale, publicSupportEmail) {
  return `<p>フォーム・案内・返信は日本語のみです。会話履歴、音声、購入証明や端末情報は自動送信しません。</p>
    <p>個人情報の請求はコードなしでも受け付けます。端末のサーバー記録の照合には、アプリで発行したコードと発行元端末からの確認が必要です。コードなしで受付後に照合が必要になった場合は、コード付きで新たに送信してください。</p>
    <p>${escapeHtml(locale.contactDisclosure)}</p>
    ${publicEmailLink(locale, publicSupportEmail)}
    <form id="contact-form" method="post" data-api-origin="${escapeHtml(origin)}"><fieldset disabled>
      <label>区分 <select name="category" required>
        <option value="">選択してください</option>
        <option value="bug">不具合</option><option value="subscription">購入・解約</option>
        <option value="ai_response">AI 応答の報告</option><option value="content_error">職業別コンテンツの誤り</option>
        <option value="privacy_request">個人情報に関する請求</option>
        <option value="seller_disclosure">運営者情報の開示請求</option><option value="other">その他</option>
      </select></label>
      <label>問い合わせ本文 <textarea name="message" maxlength="2000" required></textarea></label>
      <label>返信先メールアドレス <input name="replyTo" type="email" maxlength="254"></label>
      <label>請求コード（任意） <input name="requestCode" pattern="[A-Za-z0-9_-]{43}" autocomplete="off" disabled></label>
      <button type="submit">送信</button>
    </fieldset></form>
    <p id="contact-status" role="status" aria-live="polite">現在フォームは利用できません。${isValidPublicEmail(publicSupportEmail) ? '上記の公開メールアドレスにご相談ください。請求コード・会話本文・音声・購入証明は送らないでください。' : ''}</p>
    <script src="../../contact-form.js" defer></script>`;
}

function validateProduction({
  legalTexts,
  legalVersionSource,
  currentVersion,
  approvedVersion,
  emailOnly,
  contactFormUrl,
  contactApiOrigin,
  publicSupportEmail,
  operatorPublicName,
}) {
  if (!approvedVersion || approvedVersion.startsWith('development-')) {
    throw new Error('Production build requires an approved legal version.');
  }
  if (currentVersion !== approvedVersion) {
    throw new Error('APPROVED_LEGAL_VERSION must match currentLegalVersion in the app.');
  }
  const approvalMatch = /const String\? approvedLegalVersion = (null|'([^']+)')/.exec(legalVersionSource);
  if (!approvalMatch || approvalMatch[2] !== approvedVersion) {
    throw new Error('The app release gate must approve the same legal version before site deployment.');
  }
  if (!emailOnly && !isValidContactFormUrl(contactFormUrl)) {
    throw new Error('A valid HTTPS CONTACT_FORM_URL without query or fragment is required for production.');
  }
  if (!emailOnly && !isValidContactOrigin(contactApiOrigin)) {
    throw new Error('A valid HTTPS CONTACT_API_ORIGIN is required for production.');
  }
  for (const [file, text] of legalTexts) {
    if (!text.includes(approvedVersion)) {
      throw new Error(`${file} must include the approved legal version.`);
    }
    if (draftMarkers.test(text)) {
      throw new Error(`${file} still contains a draft or unapproved notice.`);
    }
    if (unresolvedMarkers.test(text)) {
      throw new Error(`${file} still contains an unresolved publication detail.`);
    }
    if (emailOnly) {
      const normalized = text.normalize('NFKC').replace(/\s+/gu, ' ');
      if (contactFormMarkers.test(normalized) || issuedCodeMarkers.test(normalized)) {
        throw new Error(`${file} にフォームまたは請求コード発行の案内が残っています。CONTACT_MODE=email の原本を確認してください。`);
      }
    }
  }
  if (!isValidPublicEmail(publicSupportEmail)) {
    throw new Error('A valid public PUBLIC_SUPPORT_EMAIL is required for production.');
  }
  if (!isValidOperatorName(operatorPublicName)) {
    throw new Error('A public OPERATOR_PUBLIC_NAME is required for production.');
  }
}

export async function buildSite({
  outputDirectory,
  mode = 'preview',
  contactMode = 'form',
  publicSupportEmailVerified = false,
  contactFormVerified = false,
  contactFormUrl = '',
  contactApiOrigin = '',
  publicSupportEmail = '',
  operatorPublicName = '',
  approvedLegalVersion = '',
  rootDirectory = repositoryRoot,
} = {}) {
  if (!['preview', 'production'].includes(mode)) {
    throw new Error(`Unsupported build mode: ${mode}`);
  }
  const output = resolve(outputDirectory ?? join(rootDirectory, 'apps/legal-site/_site'));
  if (!['form', 'email'].includes(contactMode)) throw new Error('Invalid CONTACT_MODE.');
  const emailOnly = contactMode === 'email';
  if (emailOnly && (contactFormUrl || contactApiOrigin)) {
    throw new Error('CONTACT_MODE=email requires empty CONTACT_FORM_URL and CONTACT_API_ORIGIN.');
  }
  if (emailOnly && !isValidPublicEmail(publicSupportEmail)) {
    throw new Error('CONTACT_MODE=email requires a valid PUBLIC_SUPPORT_EMAIL.');
  }
  const formUrl = emailOnly ? null : contactFormUrl || '../../ja/contact/index.html';
  const appLegalDir = join(rootDirectory, 'apps/mobile/assets/legal');
  const siteLegalDir = join(rootDirectory, 'apps/legal-site/legal-documents');
  const versionFile = join(
    rootDirectory,
    'apps/mobile/lib/features/terms/domain/legal_documents.dart',
  );
  const legalVersionSource = await readFile(versionFile, 'utf8');
  const currentVersionMatch = /const currentLegalVersion = '([^']+)'/.exec(
    legalVersionSource,
  );
  if (!currentVersionMatch) throw new Error('Could not read currentLegalVersion.');
  const currentVersion = currentVersionMatch[1];
  const legalTexts = [];
  for (const locale of localeOrder) {
    for (const kind of ['terms', 'privacy']) {
      const file = `${kind}_${locale}.txt`;
      legalTexts.push([file, await readFile(join(appLegalDir, file), 'utf8')]);
    }
    for (const kind of ['commerce', 'website_privacy']) {
      const file = `${kind}_${locale}.txt`;
      legalTexts.push([file, await readFile(join(siteLegalDir, file), 'utf8')]);
    }
  }

  if (contactFormUrl && !isValidContactFormUrl(contactFormUrl)) {
    throw new Error('CONTACT_FORM_URL must be an HTTPS URL without query or fragment.');
  }
  if (contactApiOrigin && !isValidContactOrigin(contactApiOrigin)) {
    throw new Error('CONTACT_API_ORIGIN must be an HTTPS origin.');
  }
  if (publicSupportEmail && !isValidPublicEmail(publicSupportEmail)) {
    throw new Error('PUBLIC_SUPPORT_EMAIL must be a valid public email address.');
  }
  if (operatorPublicName && !isValidOperatorName(operatorPublicName)) {
    throw new Error('OPERATOR_PUBLIC_NAME must be a valid public operator name.');
  }
  if (mode === 'production') {
    validateProduction({
      legalTexts,
      legalVersionSource,
      currentVersion,
      approvedVersion: approvedLegalVersion,
      emailOnly,
      contactFormUrl,
      contactApiOrigin,
      publicSupportEmail,
      operatorPublicName,
    });
    if (emailOnly && publicSupportEmailVerified !== true) {
      throw new Error('Production requires PUBLIC_SUPPORT_EMAIL_VERIFIED=true.');
    }
    if (!emailOnly && contactFormVerified !== true) {
      throw new Error('Production requires CONTACT_FORM_VERIFIED=true.');
    }
  }
  const preview = mode === 'preview';
  const legalByKey = new Map(legalTexts);

  await mkdir(output, { recursive: true });
  if (emailOnly && (await readdir(output)).includes('contact-form.js')) {
    throw new Error('Use a clean output directory without contact-form.js for email-only builds.');
  }
  await writeFile(
    join(output, 'index.html'),
    renderRootPage({ preview, operatorPublicName }),
    'utf8',
  );
  await writeFile(
    join(output, 'site.css'),
    await readFile(join(rootDirectory, 'apps/legal-site/site.css'), 'utf8'),
    'utf8',
  );
  if (!emailOnly) {
    await writeFile(
      join(output, 'contact-form.js'),
      await readFile(join(rootDirectory, 'apps/legal-site/contact-form.js'), 'utf8'),
      'utf8',
    );
  }

  for (const localeCode of localeOrder) {
    const locale = locales[localeCode];
    const base = join(output, localeCode);
    // 原本文はアプリと同じ状態に保ち、連絡先は記事の外に表示する。
    const legalPage = (kind) =>
      legalContent(legalByKey.get(`${kind}_${localeCode}.txt`)) +
      (emailOnly ? emailInstructions(locale, publicSupportEmail) : '');
    const pages = [
      ['home', locale.homeTitle, homeContent(locale)],
      ['privacy', locale.privacy, legalPage('privacy')],
      ['website-privacy', locale.websitePrivacy, legalPage('website_privacy')],
      ['terms', locale.terms, legalPage('terms')],
      ['commerce', locale.commerce, legalPage('commerce')],
      [
        'deletion',
        locale.deletion,
        deletionContent(
          locale,
          formUrl,
          publicSupportEmail,
        ),
      ],
      [
        'support',
        locale.support,
        supportContent(
          formUrl,
          locale,
          publicSupportEmail,
        ),
      ],
      ...(localeCode === 'ja'
        ? [['contact', 'お問い合わせ', emailOnly
            ? emailContent(locale, publicSupportEmail)
            : contactContent(contactApiOrigin, locale, publicSupportEmail)]]
        : []),
    ];
    for (const [page, title, content] of pages) {
      const directory = page === 'home' ? base : join(base, page);
      await mkdir(directory, { recursive: true });
      await writeFile(
        join(directory, 'index.html'),
        renderDocumentPage({
          locale,
          localeCode,
          page,
          title,
          content,
          preview,
          operatorPublicName,
        }),
        'utf8',
      );
    }
  }
  return { outputDirectory: output, pages: 2 + localeOrder.length * 7 };
}

function readArguments(args) {
  const result = {};
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    const value = args[index + 1];
    if (!value || !['--mode', '--out-dir'].includes(flag)) {
      throw new Error(`Unknown or incomplete argument: ${flag}`);
    }
    result[flag === '--mode' ? 'mode' : 'outputDirectory'] = value;
    index += 1;
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await buildSite({
      ...readArguments(process.argv.slice(2)),
      contactMode: process.env.CONTACT_MODE || 'form',
      publicSupportEmailVerified: process.env.PUBLIC_SUPPORT_EMAIL_VERIFIED === 'true',
      contactFormVerified: process.env.CONTACT_FORM_VERIFIED === 'true',
      contactFormUrl: process.env.CONTACT_FORM_URL ?? '',
      contactApiOrigin: process.env.CONTACT_API_ORIGIN ?? '',
      publicSupportEmail: process.env.PUBLIC_SUPPORT_EMAIL ?? '',
      operatorPublicName: process.env.OPERATOR_PUBLIC_NAME ?? '',
      approvedLegalVersion: process.env.APPROVED_LEGAL_VERSION ?? '',
    });
    console.log(`Built ${result.pages} HaloLang legal-site pages in ${result.outputDirectory}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Legal site build failed.');
    process.exitCode = 1;
  }
}
