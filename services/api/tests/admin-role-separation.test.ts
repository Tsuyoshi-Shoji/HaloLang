import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { expect, it } from 'vitest';
import { contactAdminVerifier } from '../src/handlers/contact-admin.js';
import { cognitoAdminVerifier } from '../src/handlers/sales-admin.js';

const actor = '57f26d92-1b14-4c80-a591-d085c7d26629';
const issuer = 'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_example';
const clientId = 'admin-client';

it('問い合わせ管理者と販売管理者のロールを相互排他する', async () => {
  const { privateKey, publicKey } = await generateKeyPair('RS256');
  const jwk = { ...await exportJWK(publicKey), kid: 'role-separation-key', alg: 'RS256' };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const verifyContact = contactAdminVerifier(issuer, clientId, keys);
  const verifySales = cognitoAdminVerifier(issuer, clientId, keys);
  const token = (groups: string[]) => new SignJWT({ token_use: 'id', 'cognito:groups': groups })
    .setProtectedHeader({ alg: 'RS256', kid: 'role-separation-key' })
    .setIssuer(issuer)
    .setAudience(clientId)
    .setSubject(actor)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);

  await expect(verifyContact(await token(['contact-admin']))).resolves.toBe(actor);
  await expect(verifySales(await token(['sales-admin']))).resolves.toBe(actor);
  await expect(verifyContact(await token(['contact-admin', 'sales-admin']))).resolves.toBeUndefined();
  await expect(verifySales(await token(['sales-admin', 'contact-admin']))).resolves.toBeUndefined();
});
