import { describe, it, expect, vi } from 'vitest';
import { ListLinksService } from '@/backend/services/linksnap/list-links';
import { UpdateLinkService } from '@/backend/services/linksnap/update-link';
import { DeleteLinkService } from '@/backend/services/linksnap/delete-link';
import type { ShortLinkRepository } from '@/backend/repositories/linksnap/short-link-repository';
import type { ShortLink } from '@/shared/contracts/linksnap';

const now = new Date('2026-08-02T08:00:00.000Z');

const linkFixture: ShortLink = {
  code: 'abc123',
  originalUrl: 'https://example.com',
  userId: 'u-1',
  createdAt: now,
  updatedAt: now,
  isBlocked: false,
  expiresAt: null,
  passwordHash: null,
};

function makeRepo(overrides: Partial<ShortLinkRepository> = {}) {
  const repository: ShortLinkRepository = {
    findByCode: vi.fn(),
    findByClientId: vi.fn(),
    create: vi.fn(),
    listByUserId: vi.fn(),
    listByUserIdIncludingDeleted: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    deleteMany: vi.fn(),
    setExpiryMany: vi.fn(),
    exists: vi.fn(),
    ...overrides,
  };
  return { repository };
}

describe('ListLinksService', () => {
  it('lists links for a user', async () => {
    const { repository } = makeRepo();
    const service = new ListLinksService(repository);
    (repository.listByUserId as ReturnType<typeof vi.fn>).mockResolvedValue([linkFixture]);

    await expect(service.execute('u-1')).resolves.toEqual([linkFixture]);
    expect(repository.listByUserId).toHaveBeenCalledWith('u-1');
  });

  it('throws when the user id is missing', async () => {
    const { repository } = makeRepo();
    const service = new ListLinksService(repository);
    await expect(service.execute('')).rejects.toThrow('User ID is required to retrieve links.');
    expect(repository.listByUserId).not.toHaveBeenCalled();
  });

  it('executeIncludingDeleted reads through the tombstone-inclusive page', async () => {
    const { repository } = makeRepo();
    const service = new ListLinksService(repository);
    const tombstoned = { ...linkFixture, deletedAt: now };
    const page = {
      links: [tombstoned],
      cursor: 'v1.cursor',
      hasMore: true,
      resetRequired: false,
    };
    (repository.listByUserIdIncludingDeleted as ReturnType<typeof vi.fn>).mockResolvedValue(page);

    await expect(service.executeIncludingDeleted('u-1')).resolves.toEqual(page);
    expect(repository.listByUserIdIncludingDeleted).toHaveBeenCalledWith('u-1');
    expect(repository.listByUserId).not.toHaveBeenCalled();
  });

  it('executeIncludingDeleted passes the decoded cursor through', async () => {
    const { repository } = makeRepo();
    const service = new ListLinksService(repository);
    const cursor = {
      since: null,
      positions: {
        short_links: { stamp: now.toISOString(), id: 'abc123', issuedAt: now.toISOString() },
      },
    };
    const page = { links: [], cursor: null, hasMore: false, resetRequired: false };
    (repository.listByUserIdIncludingDeleted as ReturnType<typeof vi.fn>).mockResolvedValue(page);

    await expect(service.executeIncludingDeleted('u-1', cursor)).resolves.toEqual(page);
    expect(repository.listByUserIdIncludingDeleted).toHaveBeenCalledWith('u-1', cursor);
  });
});

describe('UpdateLinkService', () => {
  it('updates a link the user owns', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...linkFixture,
      originalUrl: 'https://new.com',
    });

    const result = await service.execute('abc123', 'u-1', { originalUrl: 'https://new.com' });

    expect(result.originalUrl).toBe('https://new.com');
    expect(repository.update).toHaveBeenCalledWith('abc123', { originalUrl: 'https://new.com' });
  });

  it('throws when the code is missing', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    await expect(service.execute('', 'u-1', { originalUrl: 'https://new.com' })).rejects.toThrow(
      'رمز الرَّابط والمستخدم مطلوبان.'
    );
  });

  it('throws when there is nothing to update', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    await expect(service.execute('abc123', 'u-1', {})).rejects.toThrow(
      'لا توجد تغييرات لتطبيقها على الرَّابط.'
    );
    expect(repository.findByCode).not.toHaveBeenCalled();
  });

  it('throws when the user id is missing', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    await expect(service.execute('abc123', '', { originalUrl: 'https://new.com' })).rejects.toThrow(
      'رمز الرَّابط والمستخدم مطلوبان.'
    );
  });

  it('throws when the link is not found', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    await expect(
      service.execute('abc123', 'u-1', { originalUrl: 'https://new.com' })
    ).rejects.toThrow('Short link not found.');
  });

  it('throws when the user does not own the link', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    await expect(
      service.execute('abc123', 'u-2', { originalUrl: 'https://new.com' })
    ).rejects.toThrow('Unauthorized: You do not own this short link.');
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('rejects an invalid new URL', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    await expect(
      service.execute('abc123', 'u-1', { originalUrl: 'javascript:alert(1)' })
    ).rejects.toThrow('Invalid URL format. Please include http:// or https://');
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('accepts a public URL that mentions a blocked word in its path or query', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    const originalUrl = 'https://example.com/?q=10.0.0.1';
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...linkFixture,
      originalUrl,
    });

    const result = await service.execute('abc123', 'u-1', { originalUrl });

    expect(result.originalUrl).toBe(originalUrl);
    expect(repository.update).toHaveBeenCalledWith('abc123', { originalUrl });
  });

  it('changes the code when a valid new slug is given', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.exists as ReturnType<typeof vi.fn>).mockResolvedValue(false);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...linkFixture,
      code: 'new-slug',
    });

    const result = await service.execute('abc123', 'u-1', { code: 'new-slug' });

    expect(result.code).toBe('new-slug');
    expect(repository.exists).toHaveBeenCalledWith('new-slug');
    expect(repository.update).toHaveBeenCalledWith('abc123', { code: 'new-slug' });
  });

  it('skips the code update when the new slug equals the current code', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    await service.execute('abc123', 'u-1', { code: 'abc123' });

    expect(repository.exists).not.toHaveBeenCalled();
    expect(repository.update).toHaveBeenCalledWith('abc123', {});
  });

  it('rejects a new slug that is already taken', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.exists as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    await expect(service.execute('abc123', 'u-1', { code: 'taken1' })).rejects.toThrow(
      'This custom short code is already taken. Please try another one.'
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it.each(['api', 'account'])('rejects a reserved new slug: %s', async (reserved) => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    await expect(service.execute('abc123', 'u-1', { code: reserved })).rejects.toThrow(
      'This custom short code is reserved. Please try another one.'
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('rejects a too-short or too-long new slug', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    await expect(service.execute('abc123', 'u-1', { code: 'ab' })).rejects.toThrow(
      'Custom short code must be at least 3 characters long.'
    );
    await expect(service.execute('abc123', 'u-1', { code: 'a'.repeat(17) })).rejects.toThrow(
      'Custom short code must be under 16 characters.'
    );
    expect(repository.update).not.toHaveBeenCalled();
  });

  it('sets a password hash when a password is provided', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...linkFixture,
      passwordHash: 'scrypt:abc:def',
    });

    await service.execute('abc123', 'u-1', { password: 's3cret' });

    const updateCall = (repository.update as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { passwordHash: string },
    ];
    expect(updateCall[1].passwordHash).toMatch(/^scrypt:[a-f0-9]+:[a-f0-9]+$/);
  });

  it('clears the password when null is provided', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...linkFixture,
      passwordHash: null,
    });

    await service.execute('abc123', 'u-1', { password: null });

    expect(repository.update).toHaveBeenCalledWith('abc123', { passwordHash: null });
  });

  it('leaves the password unchanged when undefined is provided', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    await service.execute('abc123', 'u-1', { originalUrl: 'https://new.com' });

    const updateCall = (repository.update as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(Object.prototype.hasOwnProperty.call(updateCall[1], 'passwordHash')).toBe(false);
  });

  it('passes offline tombstone metadata through on an update replay', async () => {
    const { repository } = makeRepo();
    const service = new UpdateLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.update as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    const meta = { updatedAt: '2026-08-01T00:00:00.000Z', deletedAt: null };
    await service.execute('abc123', 'u-1', { originalUrl: 'https://new.com' }, meta);

    expect(repository.update).toHaveBeenCalledWith(
      'abc123',
      { originalUrl: 'https://new.com' },
      meta
    );
  });
});

describe('DeleteLinkService', () => {
  it('deletes a link the user owns', async () => {
    const { repository } = makeRepo();
    const service = new DeleteLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.delete as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    await expect(service.execute('abc123', 'u-1')).resolves.toBe(true);
    expect(repository.delete).toHaveBeenCalledWith('abc123', 'u-1');
  });

  it('throws when the code is missing', async () => {
    const { repository } = makeRepo();
    const service = new DeleteLinkService(repository);
    await expect(service.execute('', 'u-1')).rejects.toThrow('رمز الرَّابط مطلوب.');
  });

  it('throws when the user id is missing', async () => {
    const { repository } = makeRepo();
    const service = new DeleteLinkService(repository);
    await expect(service.execute('abc123', '')).rejects.toThrow(
      'User authorization is required to delete a link.'
    );
  });

  it('throws when the link is not found', async () => {
    const { repository } = makeRepo();
    const service = new DeleteLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(null);

    await expect(service.execute('abc123', 'u-1')).rejects.toThrow('Short link not found.');
  });

  it('throws when the user does not own the link', async () => {
    const { repository } = makeRepo();
    const service = new DeleteLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);

    await expect(service.execute('abc123', 'u-2')).rejects.toThrow(
      'Unauthorized: You do not own this short link.'
    );
    expect(repository.delete).not.toHaveBeenCalled();
  });

  it('passes the offline updatedAt through on a delete replay', async () => {
    const { repository } = makeRepo();
    const service = new DeleteLinkService(repository);
    (repository.findByCode as ReturnType<typeof vi.fn>).mockResolvedValue(linkFixture);
    (repository.delete as ReturnType<typeof vi.fn>).mockResolvedValue(true);

    const meta = { updatedAt: '2026-08-01T00:00:00.000Z' };
    await service.execute('abc123', 'u-1', meta);

    expect(repository.delete).toHaveBeenCalledWith('abc123', 'u-1', meta);
  });
});
