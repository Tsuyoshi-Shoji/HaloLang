import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { buildSite } from '../scripts/build.mjs';
import { localeOrder, locales } from '../content.mjs';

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
    assert.match(privacy, /1\.0\.0/);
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
    assert.match(contact, /method="post".*<fieldset disabled>/);
    assert.match(contact, /現在フォームは利用できません/);
    assert.doesNotMatch(contact, /上記の公開メール/);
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

test('公開メールと運営者氏名は設定値から表示し、住所・電話の未確定状態を案内する', async () => {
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
    assert.match(contact, /商用販売開始前に住所・電話番号を公開表示する予定/);
    assert.match(contact, /表示内容は未確定/);
    assert.doesNotMatch(contact, /請求から5日以内/);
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

for (const contactMode of ['form', 'email']) {
  test(`全言語の内部リンクと窓口を確認する（${contactMode}）`, async () => {
    const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
    try {
      await buildSite({ outputDirectory, mode: 'preview', contactMode, publicSupportEmail: 'help@example.com' });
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
      assert.equal(files.length, 30);
      if (contactMode === 'email') {
        await assert.rejects(access(join(outputDirectory, 'contact-form.js')), { code: 'ENOENT' });
      }
      for (const file of files) {
        const html = await readFile(file, 'utf8');
        if (contactMode === 'email') {
          assert.doesNotMatch(html, /<form|contact-form\.js|data-api-origin/);
          if (/[\\/](support|contact|deletion)[\\/]/.test(file)) {
            assert.match(html, /mailto:help@example\.com/);
            assert.doesNotMatch(html, /class="button-link"/);
          }
        }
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
}

test('メール専用の4言語の法務ページは原本の外に同じ宛先を表示する', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    await buildSite({ outputDirectory, contactMode: 'email', publicSupportEmail: 'support+test@example.com' });
    for (const locale of localeOrder) {
      for (const page of ['terms', 'privacy', 'website-privacy', 'commerce']) {
        const html = await readFile(join(outputDirectory, locale, page, 'index.html'), 'utf8');
        const end = html.indexOf('</article>');
        assert.ok(end > 0 && html.indexOf(locales[locale].emailOnly) > end);
        assert.deepEqual(html.match(/href="mailto:[^"]+"/g), ['href="mailto:support+test@example.com"']);
        assert.match(html.slice(end), />support\+test@example\.com<\/a>/);
      }
    }
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('4言語のプライバシー草案は日次振り返りとバックアップの未受入方針を表示する', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    await buildSite({ outputDirectory, contactMode: 'email', publicSupportEmail: 'help@example.com' });
    const notices = {
      ja: [/専用データベースへ分離/, /分離は一部実装/, /移行に失敗した場合、旧保存先に学習記録が残ることがあり、旧バックアップにも残り得ます/, /日次振り返りは生成から90日後の次回起動・復帰時/, /確認を得たうえで、全日付のチャット・通話の日次振り返りを全件削除/, /時計のずれや旧版の利用により、正常な記録も失われる/, /由来不明の会話・学習記録/, /安全に特定できる専用データベース/, /旧バックアップ自体や未更新端末の消去は保証できません/, /読取不能データベースの初期化や並行処理への対策は未完了/, /実DB・復元を含む受入も未完了/],
      en: [/dedicated database excluded from backups/, /Separation is partially implemented/, /If migration fails, learning records may remain in the old storage and may also remain in old backups/, /next launch or resume after 90 days from generation/, /confirmation before deleting all daily feedback for every date, for both chats and calls/, /Clock errors or use of an older version may also cause valid records to be lost/, /learning records of unknown origin/, /safely identifiable dedicated database/, /Deletion of old backups themselves or devices that are not updated cannot be guaranteed/, /resetting unreadable databases and safeguards against concurrent operations remain incomplete/, /Acceptance including real database and restoration tests is also incomplete/],
      ko: [/전용 데이터베이스로 분리/, /분리는 일부 구현/, /이행에 실패하면 이전 저장소에 학습 기록이 남을 수 있으며 이전 백업에도 남을 수 있습니다/, /일일 피드백은 생성 후 90일이 지난 다음 실행·복귀 시 삭제/, /확인을 받은 후 모든 날짜의 채팅·통화 일일 피드백을 전부 삭제/, /시계 오차나 이전 버전 사용으로 정상 기록도 사라질 수 있습니다/, /출처가 불명인 대화·학습 기록/, /안전하게 식별되는 전용 데이터베이스/, /이전 백업 자체나 업데이트하지 않은 기기의 삭제는 보장할 수 없습니다/, /읽을 수 없는 데이터베이스의 초기화와 동시 처리 대책은 미완료/, /실제 DB와 복원 시험을 포함한 검수도 미완료/],
      zh_Hans: [/专用数据库并排除在备份之外/, /分离已部分实现/, /迁移失败时，学习记录可能留在旧存储位置，也可能留在旧备份中/, /每日回顾拟在生成90天后的下次启动或恢复时删除/, /取得确认，再删除所有日期的聊天和通话每日回顾/, /时钟偏差或使用旧版本也可能导致正常记录丢失/, /来源不明的对话和学习记录/, /能够安全识别的专用数据库/, /无法保证删除旧备份本身或未更新设备上的数据/, /无法读取的数据库初始化和并发处理防护尚未完成/, /包含实际数据库和恢复测试的验收也尚未完成/],
    };
    const oldBackupClaims = {
      ja: /職業別学習記録は端末内および同一OSバックアップに保存|プロフィール・設定・学習記録は同一OSのバックアップ対象/,
      en: /Occupational learning records are stored on-device and in same-OS backups|profiles, settings and learning records are designed for backups/,
      ko: /직업별 학습 기록은 기기와 동일 OS 백업에 저장|프로필·설정·학습 기록은 동일 OS 백업 대상/,
      zh_Hans: /职业学习记录保存在设备及同一操作系统备份中|个人资料、设置和学习记录按同一操作系统备份设计/,
    };
    for (const locale of localeOrder) {
      const html = await readFile(join(outputDirectory, locale, 'privacy', 'index.html'), 'utf8');
      for (const notice of notices[locale]) assert.match(html, notice);
      assert.doesNotMatch(html, oldBackupClaims[locale]);
    }
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('メール専用の窓口と削除案内は全言語で認証情報の送付を禁止する', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    await buildSite({ outputDirectory, contactMode: 'email', publicSupportEmail: 'help@example.com' });
    const warnings = {
      ja: /パスワード・認証情報は送らない/,
      en: /passwords or credentials/,
      ko: /비밀번호나 인증 정보는 보내지 마세요/,
      zh_Hans: /密码或认证信息/,
    };
    for (const locale of localeOrder) {
      for (const page of ['support', 'deletion']) {
        const html = await readFile(join(outputDirectory, locale, page, 'index.html'), 'utf8');
        assert.match(html, warnings[locale]);
      }
    }
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('メール専用では窓口の欠落・設定混在・旧フォームの残存・法務未承認を拒否する', async () => {
  const outputDirectory = await mkdtemp(join(process.cwd(), '.halolang-legal-site-'));
  try {
    const options = { outputDirectory, contactMode: 'email', publicSupportEmail: 'help@example.com' };
    for (const publicSupportEmail of ['', 'bad..address@example.com']) {
      await assert.rejects(buildSite({ ...options, publicSupportEmail }), /PUBLIC_SUPPORT_EMAIL/);
    }
    await assert.rejects(buildSite({ ...options, contactMode: 'typo' }), /CONTACT_MODE/);
    await assert.rejects(buildSite({ ...options, contactFormUrl: 'https://example.com' }), /CONTACT_MODE/);
    await assert.rejects(buildSite({ ...options, contactApiOrigin: 'https://example.com' }), /CONTACT_MODE/);
    await assert.rejects(buildSite({ ...options, mode: 'production' }), /approved legal version/);
    await buildSite({ outputDirectory });
    await assert.rejects(buildSite(options), /clean output directory/);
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
      /app release gate must approve the same legal version/,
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

    const formOptions = {
      rootDirectory,
      mode: 'production',
      contactFormUrl: 'https://example.com/contact',
      contactApiOrigin: 'https://api.example.com',
      publicSupportEmail: 'support@example.com',
      operatorPublicName: 'Sample Operator',
      approvedLegalVersion: '1.0.0',
    };
    await assert.rejects(buildSite({ ...formOptions, publicSupportEmailVerified: true }), /CONTACT_FORM_VERIFIED/);
    const result = await buildSite({ ...formOptions, contactFormVerified: true });
    assert.equal(result.pages, 30);
    const contact = await readFile(join(rootDirectory, 'apps/legal-site/_site/ja/contact/index.html'), 'utf8');
    const mailOptions = {
      rootDirectory, outputDirectory: join(rootDirectory, 'email-site'), mode: 'production',
      contactMode: 'email', publicSupportEmail: 'support@example.com',
      operatorPublicName: 'Sample Operator', approvedLegalVersion: '1.0.0',
    };
    await assert.rejects(buildSite({ ...mailOptions, contactFormVerified: true }), /PUBLIC_SUPPORT_EMAIL_VERIFIED/);
    mailOptions.publicSupportEmailVerified = true;
    assert.equal((await buildSite(mailOptions)).pages, 30);
    for (const [directory, file, notice] of [
      [legalDirectory, 'terms_ja.txt', '問い合わせフォームで受け付けます。'],
      [siteLegalDirectory, 'website_privacy_en.txt', 'Use the PUBLIC FORM.'],
      [siteLegalDirectory, 'website_privacy_en.txt', 'Do not put passwords in forms or emails.'],
      [siteLegalDirectory, 'website_privacy_ko.txt', '양식이나 메일에 기재하지 마세요.'],
      [legalDirectory, 'privacy_zh_Hans.txt', '通过网页表单受理咨询。'],
      [siteLegalDirectory, 'commerce_ko.txt', '문의 양식으로 접수합니다.'],
      [legalDirectory, 'privacy_ja.txt', 'https://api.example.org/v1/public/contact'],
      [legalDirectory, 'terms_en.txt', 'See /v1/privacy-request-codes.'],
      [siteLegalDirectory, 'website_privacy_ko.txt', 'https://api.example.org/v1/privacy-request-confirmations'],
      [legalDirectory, 'privacy_ja.txt', 'アプリで発行した請求コードが必要です。'],
      [legalDirectory, 'terms_en.txt', 'An in-app request\ncode is required.'],
      [legalDirectory, 'privacy_en.txt', 'Use the request code issued by the app.'],
      [legalDirectory, 'terms_ko.txt', '앱에서 발급한 요청 코드가 필요합니다.'],
      [legalDirectory, 'terms_zh_Hans.txt', '请使用应用发出的请求代码。'],
    ]) {
      const path = join(directory, file);
      await writeFile(path, '1.0.0 ' + notice);
      await assert.rejects(buildSite(mailOptions), /CONTACT_MODE=email/);
      await writeFile(path, 'Approved document 1.0.0.');
    }
    await writeFile(join(legalDirectory, 'terms_ja.txt'), '1.0.0 プラットフォーム。請求コードは送らないでください。');
    await writeFile(join(legalDirectory, 'terms_en.txt'), '1.0.0 Information about the platform. Never email request codes.');
    await writeFile(join(legalDirectory, 'terms_ko.txt'), '1.0.0 요청 코드는 보내지 마세요.');
    await writeFile(join(legalDirectory, 'terms_zh_Hans.txt'), '1.0.0 请勿发送请求代码。');
    assert.equal((await buildSite(mailOptions)).pages, 30);
    await writeFile(join(legalDirectory, 'privacy_ja.txt'), '草案 1.0.0');
    await assert.rejects(buildSite(mailOptions), /draft or unapproved/);
    assert.match(contact, /href="mailto:support@example\.com"/);
    assert.match(contact, /請求コード・会話本文・音声・購入証明は送らない/);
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
