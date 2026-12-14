import { readFile, mkdir, writeFile } from 'node:fs/promises';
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

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isValidEmail(email) {
  const emailPattern =
    /^[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
  return emailPattern.test(email) && !email.toLowerCase().endsWith('.invalid');
}

function isValidDeletionUrl(value) {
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

function subjectLink(email, subject) {
  if (!email) return null;
  const [localPart, domain] = email.split('@');
  return `mailto:${encodeURIComponent(localPart)}@${domain}?subject=${encodeURIComponent(subject)}`;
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
        `<li><a href="${prefix}${code}/${page === 'home' ? 'index.html' : `${page}/index.html`}">${escapeHtml(locales[code].name)}</a></li>`,
    )
    .join('')}</ul></nav>`;
}

function renderDocumentPage({ locale, localeCode, page, title, content, preview }) {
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
  <footer><div class="shell"><p>${escapeHtml(locale.operator)}</p></div></footer>
</body>
</html>
`;
}

function renderRootPage({ preview }) {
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
  <meta name="description" content="HaloLang terms, privacy, account deletion, and support">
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
  <footer><div class="shell"><p>Operator details: legal review pending</p></div></footer>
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

function deletionContent(locale, deletionUrl) {
  const request = deletionUrl
    ? `<p><a class="button-link" href="${escapeHtml(deletionUrl)}" rel="noopener noreferrer">${escapeHtml(locale.deletionLink)}</a></p>`
    : `<p class="notice">${escapeHtml(locale.deletionPortalMissing)}</p>`;
  return `<p>${escapeHtml(locale.deletionIntro)}</p>
    <section class="card"><h2>${escapeHtml(locale.inAppTitle)}</h2><p>${escapeHtml(locale.inAppText)}</p></section>
    <section class="card"><h2>${escapeHtml(locale.externalDeleteTitle)}</h2><p>${escapeHtml(locale.externalDeleteText)}</p>${request}</section>
    <section class="card"><h2>${escapeHtml(locale.deletionScope)}</h2><p>${escapeHtml(locale.deletionScopeText)}</p><p>${escapeHtml(locale.deletionCheck)}</p></section>`;
}

function supportContent(locale, email) {
  const supportHref = subjectLink(email, locale.emailSubjectSupport);
  const contact = supportHref
    ? `<p><a class="button-link" href="${escapeHtml(supportHref)}">${escapeHtml(locale.supportCta)}</a></p>`
    : `<p class="notice">${escapeHtml(locale.emailUnconfigured)}</p>`;
  return `<p>${escapeHtml(locale.supportIntro)}</p>${contact}<p>${escapeHtml(locale.operator)}</p>`;
}

function validateProduction({
  legalTexts,
  legalVersionSource,
  currentVersion,
  approvedVersion,
  supportEmail,
  accountDeletionUrl,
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
  if (!isValidEmail(supportEmail)) {
    throw new Error('A valid public SUPPORT_EMAIL is required for production.');
  }
  if (!isValidDeletionUrl(accountDeletionUrl)) {
    throw new Error('A valid HTTPS ACCOUNT_DELETION_URL without query or fragment is required for production.');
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
  }
}

export async function buildSite({
  outputDirectory,
  mode = 'preview',
  supportEmail = '',
  accountDeletionUrl = '',
  approvedLegalVersion = '',
  rootDirectory = repositoryRoot,
} = {}) {
  if (!['preview', 'production'].includes(mode)) {
    throw new Error(`Unsupported build mode: ${mode}`);
  }
  const output = resolve(outputDirectory ?? join(rootDirectory, 'apps/legal-site/_site'));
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

  if (accountDeletionUrl && !isValidDeletionUrl(accountDeletionUrl)) {
    throw new Error('ACCOUNT_DELETION_URL must be an HTTPS URL without query or fragment.');
  }
  if (mode === 'production') {
    validateProduction({
      legalTexts,
      legalVersionSource,
      currentVersion,
      approvedVersion: approvedLegalVersion,
      supportEmail,
      accountDeletionUrl,
    });
  }
  const publicEmail = isValidEmail(supportEmail) ? supportEmail : '';
  const preview = mode === 'preview';
  const legalByKey = new Map(legalTexts);

  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'index.html'), renderRootPage({ preview }), 'utf8');
  await writeFile(
    join(output, 'site.css'),
    await readFile(join(rootDirectory, 'apps/legal-site/site.css'), 'utf8'),
    'utf8',
  );

  for (const localeCode of localeOrder) {
    const locale = locales[localeCode];
    const base = join(output, localeCode);
    const pages = [
      ['home', locale.homeTitle, homeContent(locale)],
      ['privacy', locale.privacy, legalContent(legalByKey.get(`privacy_${localeCode}.txt`))],
      [
        'website-privacy',
        locale.websitePrivacy,
        legalContent(legalByKey.get(`website_privacy_${localeCode}.txt`)),
      ],
      ['terms', locale.terms, legalContent(legalByKey.get(`terms_${localeCode}.txt`))],
      ['commerce', locale.commerce, legalContent(legalByKey.get(`commerce_${localeCode}.txt`))],
      ['deletion', locale.deletion, deletionContent(locale, accountDeletionUrl)],
      ['support', locale.support, supportContent(locale, publicEmail)],
    ];
    for (const [page, title, content] of pages) {
      const directory = page === 'home' ? base : join(base, page);
      await mkdir(directory, { recursive: true });
      await writeFile(
        join(directory, 'index.html'),
        renderDocumentPage({ locale, localeCode, page, title, content, preview }),
        'utf8',
      );
    }
  }
  return { outputDirectory: output, pages: 1 + localeOrder.length * 7 };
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
      supportEmail: process.env.SUPPORT_EMAIL ?? '',
      accountDeletionUrl: process.env.ACCOUNT_DELETION_URL ?? '',
      approvedLegalVersion: process.env.APPROVED_LEGAL_VERSION ?? '',
    });
    console.log(`Built ${result.pages} HaloLang legal-site pages in ${result.outputDirectory}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Legal site build failed.');
    process.exitCode = 1;
  }
}
