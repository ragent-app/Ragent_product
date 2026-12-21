// Outbound transactional email sender for Ragent Accounts (OTP registration & password reset).
// Uses Resend API by default because Cloudflare send_email only delivers to verified destinations.

const DEFAULT_RESEND_BASE_URL = 'https://api.resend.com';
const EMAIL_TIMEOUT_MS = 10_000;

function trimString(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeBaseUrl(value, fallback = DEFAULT_RESEND_BASE_URL) {
  const raw = trimString(value) || fallback;
  return raw.replace(/\/+$/, '');
}

function resolveCopy({ purpose, code, expiresMinutes, locale }) {
  const isZh = /^zh/i.test(trimString(locale));
  const mins = Math.max(1, Math.floor(Number(expiresMinutes) || 10));
  if (purpose === 'login_factor' || purpose === 'enroll_factor') {
    const enrolling = purpose === 'enroll_factor';
    const title = isZh ? (enrolling ? '启用邮箱二次验证' : '登录验证')
      : (enrolling ? 'Enable email verification' : 'Sign-in verification');
    const note = isZh ? `验证码将在 ${mins} 分钟后失效。请勿转发。如果不是你本人操作，请立即检查账号安全。`
      : `Valid for ${mins} minutes. Never share this code. If this was not you, review your account security now.`;
    return {
      subject: `Ragent · ${title}`,
      text: `Ragent · ${title}\n\n${code}\n\n${note}`,
      html: `<p>Ragent · ${title}</p><p style="font-size:24px;font-weight:700;letter-spacing:4px;">${code}</p><p>${note}</p>`,
    };
  }
  if (purpose === 'reset_password') {
    if (isZh) {
      return {
        subject: `Ragent 重置密码验证码：${code}`,
        text: `您的 Ragent 重置密码验证码是：${code}\n\n验证码将在 ${mins} 分钟后失效。如果这不是您的操作，请忽略此邮件。`,
        html: `<p>您的 Ragent 重置密码验证码是：</p><p style="font-size:24px;font-weight:700;letter-spacing:4px;">${code}</p><p>验证码将在 ${mins} 分钟后失效。如果这不是您的操作，请忽略此邮件。</p>`,
      };
    }
    return {
      subject: `Your Ragent password reset code: ${code}`,
      text: `Your Ragent password reset verification code is: ${code}\n\nThis code expires in ${mins} minutes. If you did not request a password reset, you can safely ignore this email.`,
      html: `<p>Your Ragent password reset verification code is:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px;">${code}</p><p>This code expires in ${mins} minutes. If you did not request a password reset, you can safely ignore this email.</p>`,
    };
  }
  if (isZh) {
    return {
      subject: `Ragent 注册验证码：${code}`,
      text: `欢迎注册 Ragent！您的邮箱验证码是：${code}\n\n验证码将在 ${mins} 分钟后失效。请勿将验证码泄露给他人。`,
      html: `<p>欢迎注册 Ragent！您的邮箱验证码是：</p><p style="font-size:24px;font-weight:700;letter-spacing:4px;">${code}</p><p>验证码将在 ${mins} 分钟后失效。请勿将验证码泄露给他人。</p>`,
    };
  }
  return {
    subject: `Your Ragent verification code: ${code}`,
    text: `Welcome to Ragent! Your email verification code is: ${code}\n\nThis code expires in ${mins} minutes. Do not share this code with anyone.`,
    html: `<p>Welcome to Ragent! Your email verification code is:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px;">${code}</p><p>This code expires in ${mins} minutes. Do not share this code with anyone.</p>`,
  };
}

export function createAccountsEmailSender({
  provider,
  apiKey,
  apiBaseUrl,
  from,
  replyTo,
  fetchImpl = globalThis.fetch,
  env = process.env,
} = {}) {
  const resolvedProvider = trimString(provider || env.RAGENT_ACCOUNTS_EMAIL_PROVIDER || 'resend_api').toLowerCase();
  const resolvedApiKey = trimString(apiKey ?? env.RAGENT_ACCOUNTS_RESEND_API_KEY ?? env.RESEND_API_KEY);
  const resolvedFrom = trimString(from ?? env.RAGENT_ACCOUNTS_EMAIL_FROM);
  const resolvedReplyTo = trimString(replyTo ?? env.RAGENT_ACCOUNTS_EMAIL_REPLY_TO);
  const resolvedBaseUrl = normalizeBaseUrl(apiBaseUrl ?? env.RAGENT_ACCOUNTS_RESEND_BASE_URL);

  const configured = resolvedProvider === 'resend_api'
    && Boolean(resolvedApiKey)
    && Boolean(resolvedFrom)
    && typeof fetchImpl === 'function';

  return Object.freeze({
    provider: configured ? 'resend_api' : 'disabled',
    configured,
    from: resolvedFrom,
    async sendVerificationCode({ to, code, purpose = 'register', locale = '', expiresMinutes = 10 }) {
      if (!configured) {
        throw Object.assign(new Error('Email verification service is not configured.'), {
          code: 'ragent_auth_email_unavailable',
          statusCode: 503,
        });
      }
      const recipient = trimString(to);
      if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
        throw Object.assign(new Error('Invalid recipient email address.'), {
          code: 'ragent_auth_email_invalid',
          statusCode: 400,
        });
      }
      if (!/^\d{6}$/.test(String(code || ''))) {
        throw new TypeError('Verification code must be 6 digits.');
      }
      const copy = resolveCopy({ purpose, code: String(code), expiresMinutes, locale });
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), EMAIL_TIMEOUT_MS);
      timer.unref?.();
      try {
        const response = await fetchImpl(`${resolvedBaseUrl}/emails`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resolvedApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: resolvedFrom,
            to: [recipient],
            subject: copy.subject,
            text: copy.text,
            html: copy.html,
            ...(resolvedReplyTo ? { reply_to: resolvedReplyTo } : {}),
          }),
          signal: controller.signal,
        });
        if (!response.ok) {
          throw Object.assign(new Error('Failed to deliver verification email.'), {
            code: 'ragent_auth_email_delivery_failed',
            statusCode: 502,
          });
        }
        return { delivered: true };
      } catch (error) {
        if (error?.code === 'ragent_auth_email_delivery_failed') throw error;
        throw Object.assign(new Error('Email delivery service unavailable.'), {
          code: 'ragent_auth_email_delivery_failed',
          statusCode: 502,
        });
      } finally {
        clearTimeout(timer);
      }
    },
  });
}
