import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { buildSite } from '../scripts/build.mjs';
import { localeOrder } from '../content.mjs';

test('preview build renders localized pages and clearly marks drafts', async () => {
  const outputDirectory = await mkdtemp(join(tmpdir(), 'halolang-legal-site-'));
  try {
    const result = await buildSite({ outputDirectory, mode: 'preview' });
    assert.equal(result.pages, 29);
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
    assert.match(privacy, /development-5/);
    assert.match(deletion, /not implemented or tested/);
    assert.doesNotMatch(deletion, /mailto:/);
    assert.match(commerce, /Standard：1,280円/);
    assert.match(websitePrivacy, /GitHub Pages/);
    await buildSite({
      outputDirectory,
      mode: 'preview',
      supportEmail: 'support+legal@example.com',
    });
    const configuredDeletion = await readFile(
      join(outputDirectory, 'ja/deletion/index.html'),
      'utf8',
    );
    const support = await readFile(
      join(outputDirectory, 'ja/support/index.html'),
      'utf8',
    );
    assert.match(configuredDeletion, /削除用Webフォームは未実装/);
    assert.doesNotMatch(configuredDeletion, /mailto:/);
    assert.match(support, /mailto:support%2Blegal@example.com/);
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('all generated internal links resolve to generated files', async () => {
  const outputDirectory = await mkdtemp(join(tmpdir(), 'halolang-legal-site-'));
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
  const outputDirectory = await mkdtemp(join(tmpdir(), 'halolang-legal-site-'));
  try {
    await assert.rejects(
      buildSite({
        outputDirectory,
        mode: 'production',
        supportEmail: 'support@example.com',
        approvedLegalVersion: '1.0.0',
      }),
      /APPROVED_LEGAL_VERSION must match currentLegalVersion/,
    );
  } finally {
    await rm(outputDirectory, { recursive: true, force: true });
  }
});

test('production build is blocked while legal documents contain unresolved details', async () => {
  const rootDirectory = await mkdtemp(join(tmpdir(), 'halolang-legal-site-'));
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
        supportEmail: 'support@example.com',
        accountDeletionUrl: 'https://example.com/delete',
        approvedLegalVersion: '1.0.0',
      }),
      /still contains an unresolved publication detail/,
    );
  } finally {
    await rm(rootDirectory, { recursive: true, force: true });
  }
});

test('production build requires all approved documents and an authenticated deletion portal URL', async () => {
  const rootDirectory = await mkdtemp(join(tmpdir(), 'halolang-legal-site-'));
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
        supportEmail: 'support@example.com',
        approvedLegalVersion: '1.0.0',
      }),
      /valid HTTPS ACCOUNT_DELETION_URL/,
    );

    const result = await buildSite({
      rootDirectory,
      mode: 'production',
      supportEmail: 'support@example.com',
      accountDeletionUrl: 'https://example.com/account/delete',
      approvedLegalVersion: '1.0.0',
    });
    assert.equal(result.pages, 29);
    const deletion = await readFile(
      join(rootDirectory, 'apps/legal-site/_site/ja/deletion/index.html'),
      'utf8',
    );
    assert.match(deletion, /href="https:\/\/example.com\/account\/delete"/);
    assert.doesNotMatch(deletion, /mailto:/);

    await assert.rejects(
      buildSite({
        rootDirectory,
        mode: 'production',
        supportEmail: 'support@example.com',
        accountDeletionUrl: 'https://example.com/delete?email=user@example.com',
        approvedLegalVersion: '1.0.0',
      }),
      /without query or fragment/,
    );
  } finally {
    await rm(rootDirectory, { recursive: true, force: true });
  }
});
