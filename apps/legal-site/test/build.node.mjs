import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { buildSite } from '../scripts/build.mjs';
import { localeOrder } from '../content.mjs';

test('preview build renders localized pages and clearly marks drafts', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    const result = await buildSite({ outputDirectory, mode: 'preview' });
    assert.equal(result.pages, 30);
    const root = await readFile(join(outputDirectory, 'index.html'), 'utf8');
    const privacy = await readFile(
      join(outputDirectory, 'ja/privacy/index.html'),
      'utf8',
    );
    const deletion = await readFile(
      join(outputDirectory, 'en/deletion/index.html'),
      'utf8',
    );
    const commerce = await readFile(
      join(outputDirectory, 'ja/commerce/index.html'),
      'utf8',
    );
    const websitePrivacy = await readFile(
      join(outputDirectory, 'en/website-privacy/index.html'),
      'utf8',
    );
    assert.match(root, /Development preview/);
    assert.match(privacy, /開発用プレビューです/);
    assert.match(privacy, /development-7/);
    assert.match(deletion, /does not have user accounts or sign-in/);
    assert.match(deletion, /confirmation from the issuing device/);
    assert.doesNotMatch(deletion, /mailto:/);
    assert.match(commerce, /Standard：1,480円/);
    assert.match(websitePrivacy, /GitHub Pages/);
    await buildSite({ outputDirectory, mode: 'preview' });
    const configuredDeletion = await readFile(
      join(outputDirectory, 'ja/deletion/index.html'),
      'utf8',
    );
    const support = await readFile(
      join(outputDirectory, 'ja/support/index.html'),
      'utf8',
    );
    assert.match(configuredDeletion, /コードなしでも受け付け/);
    assert.doesNotMatch(configuredDeletion, /mailto:/);
    assert.match(support, /ja\/contact\/index\.html/);
    assert.doesNotMatch(support, /mailto:/);
    const contact = await readFile(join(outputDirectory, 'ja/contact/index.html'), 'utf8');
    assert.match(contact, /フォーム・案内・返信は日本語のみ/);
    assert.match(contact, /privacy_request/);
    assert.match(contact, /コードなしでも受け付け/);
    const cancellationWarnings = {
      ja: /データ削除やアプリのアンインストールでは定期購入は解約されません/,
      en: /Deleting data or uninstalling the app does not cancel the subscription/,
      ko: /데이터 삭제 또는 앱 삭제만으로 구독이 해지되지는 않습니다/,
      zh_Hans: /删除数据或卸载应用不会取消订阅/,
    };
    const callAllowances = {
      ja: /1回最大30分・月最大900分/,
      en: /30 minutes per call and 900 minutes per month/,
      ko: /1회 최대 30분·월 최대 900분/,
      zh_Hans: /每次最多30分钟、每月最多900分钟/,
    };
    const trialTerms = {
      ja: [/3日間のPremium無料体験/, /適用資格はストアの判定/, /体験終了前にストアの条件に従って解約しない場合、体験後は有料の定期購入に自動更新/, /実際の請求額や更新条件は購入時のストア画面/],
      en: [/three-day Premium free trial/, /eligibility determined by the store/, /Unless canceled before the trial ends in accordance with the store&#39;s terms, it is planned to renew automatically as a paid subscription/, /actual charge and renewal terms on the store screen at purchase/],
      ko: [/3일간의 Premium 무료 체험/, /자격은 스토어에서 판단/, /체험 종료 전 스토어 조건에 따라 해지하지 않으면 체험 후 유료 구독으로 자동 갱신/, /실제 청구액과 갱신 조건은 구매 시 스토어 화면/],
      zh_Hans: [/3天 Premium 免费试用/, /资格由商店判定/, /未在试用结束前依商店条件取消，试用后计划自动续订为付费订阅/, /购买时查看商店显示的实际费用和续订条件/],
    };
    for (const locale of localeOrder) {
      const page = await readFile(join(outputDirectory, locale, 'deletion', 'index.html'), 'utf8');
      assert.match(page, /href="\.\.\/\.\.\/ja\/contact\/index\.html"/);
      assert.doesNotMatch(page, /Cognito|mailto:/i);
      const notice = await readFile(join(outputDirectory, locale, 'website-privacy', 'index.html'), 'utf8');
      assert.doesNotMatch(notice, /Cognito/i);
      const disclosure = await readFile(join(outputDirectory, locale, 'commerce', 'index.html'), 'utf8');
      assert.match(disclosure, cancellationWarnings[locale]);
      assert.match(disclosure, callAllowances[locale]);
      for (const term of trialTerms[locale]) assert.match(disclosure, term);
      assert.doesNotMatch(disclosure, /930/);
      assert.doesNotMatch(disclosure, /Cognito|アカウント削除|delet(?:e|ing) (?:your |an? )?account|계정 삭제|删除账户/i);
    }
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('問い合わせフォームは日本語で安全な API 接続先のみを使う', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    await buildSite({ outputDirectory, contactApiOrigin: 'https://api.example.com' });
    const contact = await readFile(join(outputDirectory, 'ja/contact/index.html'), 'utf8');
    assert.match(contact, /フォーム・案内・返信は日本語のみ/);
    assert.match(contact, /privacy_request/);
    assert.match(contact, /コードなしでも受け付け/);
    assert.match(contact, /data-api-origin="https:\/\/api\.example\.com"/);
    await assert.rejects(buildSite({ outputDirectory, contactApiOrigin: 'http://example.com' }), /HTTPS origin/);
    await assert.rejects(buildSite({ outputDirectory, contactApiOrigin: 'https://example.com/path' }), /HTTPS origin/);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('公開メールと運営者氏名は設定値から表示し、住所・電話の請求期限を案内する', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    await buildSite({
      outputDirectory,
      publicSupportEmail: 'support@example.com',
      operatorPublicName: '公開運営者',
    });
    const root = await readFile(join(outputDirectory, 'index.html'), 'utf8');
    const contact = await readFile(join(outputDirectory, 'ja/contact/index.html'), 'utf8');
    const support = await readFile(join(outputDirectory, 'ja/support/index.html'), 'utf8');
    const deletion = await readFile(join(outputDirectory, 'ja/deletion/index.html'), 'utf8');
    assert.match(root, /Operator name：公開運営者/);
    assert.match(contact, /運営者氏名：公開運営者/);
    assert.match(contact, /請求から5日以内にメールで案内/);
    assert.match(contact, /個人運営のため遅れる場合があります/);
    for (const page of [contact, support, deletion]) {
      assert.match(page, /href="mailto:support@example\.com"/);
      assert.match(page, /support@example\.com/);
    }

    await assert.rejects(
      buildSite({ outputDirectory, publicSupportEmail: 'javascript:alert(1)' }),
      /PUBLIC_SUPPORT_EMAIL must be a valid public email address/,
    );
    await assert.rejects(
      buildSite({
        outputDirectory,
        publicSupportEmail: 'support?subject=changed@example.com',
      }),
      /PUBLIC_SUPPORT_EMAIL must be a valid public email address/,
    );
    await assert.rejects(
      buildSite({ outputDirectory, operatorPublicName: '公開運営者\n<script>' }),
      /OPERATOR_PUBLIC_NAME must be a valid public operator name/,
    );
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('all generated internal links resolve to generated files', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    await buildSite({ outputDirectory, mode: 'preview' });
    const files = [];
    async function collectFiles(directory) {
      for (const entry of await readdir(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) {
          await collectFiles(path);
        } else if (entry.name.endsWith('.html')) {
          files.push(path);
        }
      }
    }

    await collectFiles(outputDirectory);
    for (const file of files) {
      const html = await readFile(file, 'utf8');
      const hrefs = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
      for (const href of hrefs) {
        if (href.startsWith('mailto:') || href.startsWith('https://')) continue;
        await access(resolve(dirname(file), href));
      }
    }
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('production build is blocked while legal documents are unapproved', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    await assert.rejects(
      buildSite({
        outputDirectory,
        mode: 'production',
        approvedLegalVersion: '1.0.0',
      }),
      /APPROVED_LEGAL_VERSION must match currentLegalVersion/,
    );
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('production build is blocked while legal documents contain unresolved details', async () => {
  const rootDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    const legalDirectory = join(rootDirectory, 'apps/mobile/assets/legal');
    const siteLegalDirectory = join(rootDirectory, 'apps/legal-site/legal-documents');
    const versionDirectory = join(
      rootDirectory,
      'apps/mobile/lib/features/terms/domain',
    );
    const siteDirectory = join(rootDirectory, 'apps/legal-site');
    await mkdir(legalDirectory, { recursive: true });
    await mkdir(siteLegalDirectory, { recursive: true });
    await mkdir(versionDirectory, { recursive: true });
    await mkdir(siteDirectory, { recursive: true });
    await writeFile(
      join(versionDirectory, 'legal_documents.dart'),
      "const currentLegalVersion = '1.0.0';\nconst String? approvedLegalVersion = '1.0.0';",
    );
    await writeFile(join(siteDirectory, 'site.css'), '');
    for (const locale of localeOrder) {
      for (const kind of ['terms', 'privacy']) {
        const detail = locale === 'en' && kind === 'privacy'
          ? 'This detail is not confirmed. Legal version 1.0.0.'
          : 'Approved document 1.0.0.';
        await writeFile(
          join(legalDirectory, `${kind}_${locale}.txt`),
          detail,
        );
      }
      for (const kind of ['commerce', 'website_privacy']) {
        await writeFile(
          join(siteLegalDirectory, `${kind}_${locale}.txt`),
          `Approved document 1.0.0.`,
        );
      }
    }

    await assert.rejects(
      buildSite({
        rootDirectory,
        mode: 'production',
        contactFormUrl: 'https://example.com/contact',
        contactApiOrigin: 'https://api.example.com',
        approvedLegalVersion: '1.0.0',
      }),
      /still contains an unresolved publication detail/,
    );
  } finally {
    await rm(rootDirectory, { recursive: true, force: true });
  }
});

test('production build requires approved documents and contact endpoints without a deletion portal', async () => {
  const rootDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    const legalDirectory = join(rootDirectory, 'apps/mobile/assets/legal');
    const siteLegalDirectory = join(rootDirectory, 'apps/legal-site/legal-documents');
    const versionDirectory = join(
      rootDirectory,
      'apps/mobile/lib/features/terms/domain',
    );
    const siteDirectory = join(rootDirectory, 'apps/legal-site');
    await mkdir(legalDirectory, { recursive: true });
    await mkdir(siteLegalDirectory, { recursive: true });
    await mkdir(versionDirectory, { recursive: true });
    await mkdir(siteDirectory, { recursive: true });
    await writeFile(
      join(versionDirectory, 'legal_documents.dart'),
      "const currentLegalVersion = '1.0.0';\nconst String? approvedLegalVersion = '1.0.0';",
    );
    await writeFile(join(siteDirectory, 'site.css'), '');
    await writeFile(join(siteDirectory, 'contact-form.js'), '');
    for (const locale of localeOrder) {
      for (const kind of ['terms', 'privacy']) {
        await writeFile(
          join(legalDirectory, `${kind}_${locale}.txt`),
          'Approved document 1.0.0.',
        );
      }
      for (const kind of ['commerce', 'website_privacy']) {
        await writeFile(
          join(siteLegalDirectory, `${kind}_${locale}.txt`),
          'Approved document 1.0.0.',
        );
      }
    }

    await assert.rejects(
      buildSite({
        rootDirectory,
        mode: 'production',
        contactApiOrigin: 'https://api.example.com',
        approvedLegalVersion: '1.0.0',
      }),
      /valid HTTPS CONTACT_FORM_URL/,
    );
    await assert.rejects(
      buildSite({
        rootDirectory,
        mode: 'production',
        contactFormUrl: 'https://example.com/contact',
        contactApiOrigin: 'https://api.example.com',
        approvedLegalVersion: '1.0.0',
      }),
      /valid public PUBLIC_SUPPORT_EMAIL/,
    );
    await assert.rejects(
      buildSite({
        rootDirectory,
        mode: 'production',
        contactFormUrl: 'https://example.com/contact',
        contactApiOrigin: 'https://api.example.com',
        publicSupportEmail: 'support@example.com',
        approvedLegalVersion: '1.0.0',
      }),
      /public OPERATOR_PUBLIC_NAME/,
    );

    const result = await buildSite({
      rootDirectory,
      mode: 'production',
      contactFormUrl: 'https://example.com/contact',
      contactApiOrigin: 'https://api.example.com',
      publicSupportEmail: 'support@example.com',
      operatorPublicName: 'Sample Operator',
      approvedLegalVersion: '1.0.0',
    });
    assert.equal(result.pages, 30);
    const deletion = await readFile(
      join(rootDirectory, 'apps/legal-site/_site/ja/deletion/index.html'),
      'utf8',
    );
    assert.match(deletion, /href="https:\/\/example.com\/contact"/);
    assert.match(deletion, /href="mailto:support@example\.com"/);
    assert.match(deletion, /利用者アカウントやログインはありません/);

    await assert.rejects(
      buildSite({
        rootDirectory,
        mode: 'production',
        contactFormUrl: 'https://example.com/contact?email=user@example.com',
        contactApiOrigin: 'https://api.example.com',
        publicSupportEmail: 'support@example.com',
        operatorPublicName: 'Sample Operator',
        approvedLegalVersion: '1.0.0',
      }),
      /without query or fragment/,
    );
  } finally {
    await rm(rootDirectory, { recursive: true, force: true });
  }
});
