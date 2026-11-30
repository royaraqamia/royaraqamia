import { AuthService, type AuthServiceDeps } from '@/backend/services/auth/auth-service';
import type { AuthGateway } from '@/backend/clients/auth-gateway';
import { createSupabaseAuthGateway } from '@/backend/clients/supabase-auth-gateway';
import { getAdminSupabase } from '@/backend/config/supabase';
import { createServerSupabaseClient } from '@/backend/config/supabase-server';
import { OTP_CONFIG } from '@/backend/config/otp';
import {
  EMAIL_VALIDITY,
  sendOtpEmail,
  sendPasswordResetEmail,
  sendAccountExistsEmail,
} from '@/backend/config/email';
import { SupabaseOtpRepository } from '@/backend/repositories/otp/supabase-otp-repository';
import { SupabasePasswordResetTokenRepository } from '@/backend/repositories/password-reset/supabase-password-reset-token-repository';
import { createUserProfileRepository } from '@/backend/repositories/users/user-profile-repository';
import {
  checkRateLimit,
  getRateLimitDecision,
  getRateLimitRemaining,
} from '@/backend/config/rate-limiter';
import { createTurnstileVerifier } from '@/backend/config/turnstile';
import { getPasswordBreachChecker } from '@/backend/config/password-breach';
import { env } from '@/backend/config/env';
import { createServerPendingLoginStore } from '@/backend/transport/pending-login-server-store';

export async function createServerAuthService(): Promise<AuthService> {
  return createAuthService(
    createSupabaseAuthGateway(await createServerSupabaseClient(), getAdminSupabase()),
    {
      otpRepository: new SupabaseOtpRepository(getAdminSupabase()),
      passwordResetTokenRepository: new SupabasePasswordResetTokenRepository(getAdminSupabase()),
    }
  );
}

export function createAuthService(
  gateway: AuthGateway,
  deps: Partial<AuthServiceDeps> = {}
): AuthService {
  return new AuthService(gateway, {
    otpRepository: new SupabaseOtpRepository(getAdminSupabase()),
    userProfileRepository: createUserProfileRepository(getAdminSupabase()),
    passwordResetTokenRepository: new SupabasePasswordResetTokenRepository(getAdminSupabase()),
    emailClient: {
      sendOtpEmail,
      sendPasswordResetEmail,
      sendAccountExistsEmail,
      sendBroadcastEmails: async () => 0,
    },
    rateLimiter: {
      checkRateLimit: (key, limit, windowMs) =>
        checkRateLimit(key, limit, windowMs, { failClosed: true }),
      getRateLimitRemaining: (key, limit, windowMs) =>
        getRateLimitRemaining(key, limit, windowMs, { failClosed: true }),
      getRateLimitDecision: (key, limit, windowMs) =>
        getRateLimitDecision(key, limit, windowMs, { failClosed: true }),
    },
    verifyTurnstile: createTurnstileVerifier(env.turnstileSecret),
    passwordBreachChecker: getPasswordBreachChecker(),
    pendingLoginStore: createServerPendingLoginStore(),
    otpTtlMinutes: OTP_CONFIG.TTL_MINUTES,
    otpResendCooldownSeconds: OTP_CONFIG.RESEND_COOLDOWN_SECONDS,
    otpMaxAttempts: OTP_CONFIG.MAX_ATTEMPTS,
    otpVerifyMaxPerMinute: OTP_CONFIG.VERIFY_MAX_PER_MINUTE,
    passwordResetTokenTtlMinutes: EMAIL_VALIDITY.PASSWORD_RESET_HOURS * 60,
    siteUrl: env.origin,
    ...deps,
  });
}
