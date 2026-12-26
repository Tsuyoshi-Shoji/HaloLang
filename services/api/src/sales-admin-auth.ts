import type { CognitoAuth, SignInOutput } from 'amazon-cognito-identity-js';

type AuthClient = Pick<CognitoAuth, 'signIn' | 'confirmSignIn' | 'signOut' | 'fetchAuthSession'>;
type Step = { readonly kind: 'password' | 'totp' | 'setup'; readonly secret?: string } |
  { readonly kind: 'ready' | 'restart' };

export class SalesAdminAuth {
  private step: Step | undefined;
  private verifiedTotp = false;
  private enrolled = false;

  constructor(private readonly auth: AuthClient) {}

  async signIn(username: string, password: string): Promise<Step> {
    this.verifiedTotp = false;
    this.enrolled = false;
    return this.next(await this.auth.signIn({ username, password, options: { authFlowType: 'USER_SRP_AUTH' } }));
  }

  async confirm(value: string): Promise<Step> {
    if (!this.step || this.step.kind === 'ready' || this.step.kind === 'restart') {
      throw new Error('認証手順を最初からやり直してください。');
    }
    const previous = this.step.kind;
    const result = await this.auth.confirmSignIn({ challengeResponse: value });
    if (previous === 'totp' && result.isSignedIn) this.verifiedTotp = true;
    if (previous === 'setup') this.enrolled = true;
    return this.next(result);
  }

  async token(): Promise<string> {
    if (!this.verifiedTotp || this.step?.kind !== 'ready') throw new Error('TOTP 認証が必要です。');
    const token = (await this.auth.fetchAuthSession()).tokens?.idToken?.toString();
    if (!token) throw new Error('認証が期限切れです。再ログインしてください。');
    return token;
  }

  async signOut(): Promise<void> {
    this.verifiedTotp = false;
    this.step = undefined;
    await this.auth.signOut();
  }

  private async next(result: SignInOutput): Promise<Step> {
    if (result.isSignedIn && result.nextStep.signInStep === 'DONE') {
      if (this.enrolled || !this.verifiedTotp) {
        await this.auth.signOut();
        return this.step = { kind: 'restart' };
      }
      return this.step = { kind: 'ready' };
    }
    switch (result.nextStep.signInStep) {
      case 'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED':
        if (result.nextStep.missingAttributes?.length) throw new Error('管理者の必須属性が不足しています。');
        return this.step = { kind: 'password' };
      case 'CONFIRM_SIGN_IN_WITH_TOTP_CODE':
        return this.step = { kind: 'totp' };
      case 'CONTINUE_SIGN_IN_WITH_TOTP_SETUP':
        return this.step = { kind: 'setup', secret: result.nextStep.totpSetupDetails.sharedSecret };
      default:
        throw new Error('対応していない認証手順です。管理者設定を確認してください。');
    }
  }
}
