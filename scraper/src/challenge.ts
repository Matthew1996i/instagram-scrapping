import { HttpException } from '@nestjs/common';

export type ChallengeKind = 'captcha' | 'verification';

export function detectChallenge(url: string, bodyText: string, captchaFrame: boolean): ChallengeKind | null {
  if (/\/auth_platform\/recaptcha\//i.test(url) || captchaFrame ||
      /complete (?:the )?captcha|solve (?:the )?captcha|verify (?:you are|you're) human|verifique que você é humano/i.test(bodyText)) {
    return 'captcha';
  }
  if (/\/(?:challenge|checkpoint)\//i.test(url) || /\/auth_platform\/codeentry(?:\/|$)/i.test(url) || /\/accounts\/(?:two_factor_authentication|suspended|confirm_email)(?:\/|$)/i.test(url) ||
      /confirm (?:it is|it's) you|confirme que é você|security code|código de segurança/i.test(bodyText) ||
      /\/(?:accounts|auth_platform|challenge|checkpoint)\//i.test(url) &&
      /check (?:your )?(?:notifications|other device)|approve (?:the|this) login|verifique.*(?:notificaç|outro dispositivo)|aprove.*(?:login|entrada)|código de (?:confirmação|verificação)|confirmation code|verification code/i.test(bodyText)) {
    return 'verification';
  }
  return null;
}

export class InstagramChallengeException extends HttpException {
  constructor(kind: ChallengeKind) {
    super({
      code: 'instagram_challenge_required',
      kind,
      message: 'Instagram requires manual verification. Complete npm run login and reload the session.',
    }, 409);
  }
}
