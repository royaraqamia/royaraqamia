import { describe, it, expect } from 'vitest';
import { LoginSchema, SignupSchema, UpdatePasswordSchema } from '@/shared/contracts/auth';

describe('LoginSchema', () => {
  it('accepts valid email and password', () => {
    const result = LoginSchema.safeParse({ email: 'test@example.com', password: 'abc123' });
    expect(result.success).toBe(true);
  });

  it('rejects invalid email', () => {
    const result = LoginSchema.safeParse({ email: 'not-an-email', password: 'abc123' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('البريد الإلكتروني غير صحيح');
  });

  it('rejects password shorter than 6 characters', () => {
    const result = LoginSchema.safeParse({ email: 'test@example.com', password: '12345' });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('6');
  });

  it('rejects empty email', () => {
    const result = LoginSchema.safeParse({ email: '', password: 'abc123' });
    expect(result.success).toBe(false);
  });

  it('rejects empty password', () => {
    const result = LoginSchema.safeParse({ email: 'test@example.com', password: '' });
    expect(result.success).toBe(false);
  });
});

describe('SignupSchema', () => {
  it('accepts valid name, email and strong password', () => {
    const result = SignupSchema.safeParse({
      name: 'Test User',
      email: 'test@example.com',
      password: 'StrongP@ss1',
    });
    expect(result.success).toBe(true);
  });

  it('rejects short name', () => {
    const result = SignupSchema.safeParse({
      name: 'A',
      email: 'test@example.com',
      password: 'StrongP@ss1',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('حرفين');
  });

  it('rejects a name over 80 characters', () => {
    const result = SignupSchema.safeParse({
      name: 'a'.repeat(81),
      email: 'test@example.com',
      password: 'StrongP@ss1',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('طويل');
  });

  it('trims the name before storing it', () => {
    const result = SignupSchema.safeParse({
      name: '  Test User  ',
      email: 'test@example.com',
      password: 'StrongP@ss1',
    });
    expect(result.success).toBe(true);
    expect(result.data?.name).toBe('Test User');
  });

  it('rejects password without uppercase letter', () => {
    const result = SignupSchema.safeParse({
      name: 'Test User',
      email: 'test@example.com',
      password: 'weakp@ss1',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('حرف كبير');
  });

  it('rejects password without lowercase letter', () => {
    const result = SignupSchema.safeParse({
      name: 'Test User',
      email: 'test@example.com',
      password: 'WEAKP@SS1',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('حرف صغير');
  });

  it('rejects password without number', () => {
    const result = SignupSchema.safeParse({
      name: 'Test User',
      email: 'test@example.com',
      password: 'WeakP@sss',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('رقم');
  });

  it('rejects password without special character', () => {
    const result = SignupSchema.safeParse({
      name: 'Test User',
      email: 'test@example.com',
      password: 'WeakPass1',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('رمز خاص');
  });

  it('rejects password shorter than 8 characters', () => {
    const result = SignupSchema.safeParse({
      name: 'Test User',
      email: 'test@example.com',
      password: 'Sh0rt!',
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('8');
  });

  it('rejects invalid email in signup', () => {
    const result = SignupSchema.safeParse({
      name: 'Test User',
      email: 'bad-email',
      password: 'StrongP@ss1',
    });
    expect(result.success).toBe(false);
  });
});

describe('UpdatePasswordSchema', () => {
  it('accepts strong password', () => {
    const result = UpdatePasswordSchema.safeParse({ password: 'StrongP@ss1' });
    expect(result.success).toBe(true);
  });

  it('rejects weak password without uppercase', () => {
    const result = UpdatePasswordSchema.safeParse({ password: 'weakp@ss1' });
    expect(result.success).toBe(false);
  });

  it('rejects weak password without lowercase', () => {
    const result = UpdatePasswordSchema.safeParse({ password: 'WEAKP@SS1' });
    expect(result.success).toBe(false);
  });

  it('rejects weak password shorter than 8', () => {
    const result = UpdatePasswordSchema.safeParse({ password: 'Abc1@' });
    expect(result.success).toBe(false);
  });
});
