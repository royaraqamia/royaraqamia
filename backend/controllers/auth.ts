import type { RateLimitPolicy } from '@/backend/config/rate-limiter';
import { createServerAuthService } from '@/backend/config/auth';
import { jsonResult, type HttpResult } from '@/backend/transport/http-result';
import { safeRedirect } from '@/shared/safe-redirect';
import type {
  LoginResult,
  OAuthResult,
  SignupResult,
  SimpleResult,
  UpdatePasswordResult,
  VerifyOtpResult,
} from '@/backend/services/auth/auth-service';

/**
 * The per-IP ceilings the auth routes declare to the route descriptor (#2470).
 * They used to sit inside the auth service after the body was parsed; the
 * descriptor installs them now, before the body is read, with the same keys,
 * limits and sentences the service answered with.
 */
const AUTH_IP_RATE_LIMITS = {
  signup: {
    limit: 10,
    windowMs: 60 * 60 * 1000,
    message: 'تم تجاوز الحد الأقصى للمحاولات. يرجى المحاولة لاحقاً',
  },
  login: {
    limit: 30,
    windowMs: 60 * 1000,
    message: 'تم تجاوز الحد الأقصى لمحاولات الدُّخول. يرجى المحاولة بعد دقيقة',
  },
  verify: {
    limit: 30,
    windowMs: 60 * 1000,
    message: 'تم تجاوز عدد محاولات التحقق المسموح بها. يرجى المحاولة لاحقاً',
  },
  resend: {
    limit: 5,
    windowMs: 60 * 1000,
    message: 'يرجى الانتظار قبل إعادة الإرسال',
  },
  reset: {
    limit: 10,
    windowMs: 60 * 60 * 1000,
    message: 'تم تجاوز الحد الأقصى للمحاولات. يرجى المحاولة لاحقاً',
  },
  update: {
    limit: 30,
    windowMs: 60 * 1000,
    message: 'تم تجاوز عدد محاولات التحقق المسموح بها. يرجى المحاولة لاحقاً',
  },
} as const;

export type AuthIpRateLimitScope = keyof typeof AUTH_IP_RATE_LIMITS;

export function authIpRateLimitPolicy(scope: AuthIpRateLimitScope, ip: string): RateLimitPolicy {
  const { limit, windowMs, message } = AUTH_IP_RATE_LIMITS[scope];
  return {
    key: `${scope}_ip:${ip}`,
    failClosed: true,
    limit,
    windowMs,
    message,
  };
}

export async function login(body: Record<string, unknown>): Promise<HttpResult> {
  const authService = await createServerAuthService();
  const result: LoginResult = await authService.login({
    email: (body.email ?? '') as string,
    password: (body.password ?? '') as string,
    redirectTo: (body.redirectTo ?? null) as string | null,
    turnstileToken: (body.turnstileToken ?? '') as string,
  });

  if ('needsOtp' in result) {
    return jsonResult(200, { needsOtp: true, redirectUrl: result.redirectUrl });
  }

  if (!result.ok) {
    return jsonResult(400, { error: result.message });
  }

  return jsonResult(200, { redirectUrl: result.redirectUrl });
}

export async function signup(body: Record<string, unknown>): Promise<HttpResult> {
  const authService = await createServerAuthService();
  const result: SignupResult = await authService.signup({
    name: (body.name ?? '') as string,
    email: (body.email ?? '') as string,
    password: (body.password ?? '') as string,
    redirectTo: (body.redirectTo ?? null) as string | null,
    turnstileToken: (body.turnstileToken ?? '') as string,
  });

  if (!result.ok) {
    return jsonResult(400, { error: result.message });
  }

  return jsonResult(200, { redirectUrl: result.redirectUrl });
}

export async function verifyOtp(body: Record<string, unknown>): Promise<HttpResult> {
  const authService = await createServerAuthService();
  const result: VerifyOtpResult = await authService.verifyOtp({
    email: (body.email ?? '') as string,
    otp: (body.otp ?? '') as string,
    redirectTo: (body.redirectTo ?? null) as string | null,
  });

  if (!result.ok) {
    return jsonResult(400, { error: result.message });
  }

  return jsonResult(200, { success: true, redirectTo: result.redirectUrl });
}

export async function resendOtp(body: Record<string, unknown>): Promise<HttpResult> {
  const authService = await createServerAuthService();
  const result: SimpleResult = await authService.resendOtp({
    email: (body.email ?? '') as string,
    turnstileToken: (body.turnstileToken ?? '') as string,
  });

  if (!result.ok) {
    return jsonResult(400, { error: result.message });
  }

  return jsonResult(200, { message: result.message ?? '' });
}

export async function resetPassword(body: Record<string, unknown>): Promise<HttpResult> {
  const authService = await createServerAuthService();
  const result: SimpleResult = await authService.resetPassword({
    email: (body.email ?? '') as string,
    redirectTo: (body.redirectTo ?? null) as string | null,
    turnstileToken: (body.turnstileToken ?? '') as string,
  });

  if (!result.ok) {
    return jsonResult(400, { error: result.message });
  }

  return jsonResult(200, { message: result.message ?? '' });
}

export async function updatePassword(body: Record<string, unknown>): Promise<HttpResult> {
  const authService = await createServerAuthService();
  const result: UpdatePasswordResult = await authService.updatePassword({
    password: (body.password ?? '') as string,
    confirmPassword: (body.confirmPassword ?? '') as string,
    token: (body.token ?? '') as string,
    email: (body.email ?? '') as string,
    redirectTo: (body.redirectTo ?? null) as string | null,
  });

  if (!result.ok) {
    return jsonResult(400, { error: result.message });
  }

  return jsonResult(200, {
    redirectUrl: result.redirectUrl,
  });
}

export async function signInWithGoogle(body: Record<string, unknown>): Promise<HttpResult> {
  const authService = await createServerAuthService();
  const result: OAuthResult = await authService.signInWithOAuth(
    'google',
    (body.redirectTo as string | undefined) ?? undefined,
    { nativeShell: body.nativeShell === true }
  );

  if (!result.ok) {
    return jsonResult(400, { error: result.message });
  }

  return jsonResult(200, { url: result.url });
}

/**
 * Resolves where `/auth/callback` should send the visitor. Returns a
 * site-relative path, so the route can resolve it against the request's own
 * origin and stays immune to a hostile `next` (which only ever survives as a
 * safe path, or is dropped in favour of the login page).
 */
export async function completeOAuthSignIn(
  searchParams: URLSearchParams
): Promise<{ location: string }> {
  const next = searchParams.get('next');
  const authService = await createServerAuthService();
  const result = await authService.completeOAuthSignIn({
    code: searchParams.get('code') ?? '',
    next,
  });

  if (result.ok) {
    return { location: result.redirectUrl };
  }

  const params = new URLSearchParams({ error: 'oauth_failed' });
  const safeNext = safeRedirect(next);
  if (safeNext !== '/') params.set('redirect', safeNext);
  return { location: `/auth/login?${params.toString()}` };
}

export async function logout(): Promise<HttpResult> {
  try {
    const service = await createServerAuthService();
    await service.logout();
    return jsonResult(200, { success: true });
  } catch {
    return jsonResult(500, { error: 'فشل تسجيل الخروج' });
  }
}
