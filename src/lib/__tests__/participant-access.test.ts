import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestPasswordReset } from '@/actions/auth';

const mocks = vi.hoisted(() => ({
  $queryRaw: vi.fn().mockResolvedValue([{ id: 'test' }]),
  user: { findUnique: vi.fn() },
  activityLog: { create: vi.fn() },
  authToken: { updateMany: vi.fn(), create: vi.fn() },
  send: vi.fn().mockResolvedValue({ transport: 'console' }),
}));

vi.mock('@/lib/db/prisma', () => ({
  prisma: { ...mocks, $transaction: (run: (tx: typeof mocks) => unknown) => run(mocks) },
}));
vi.mock('@/lib/email/send', () => ({ sendMail: mocks.send }));
vi.mock('@/lib/links', () => ({ SITE_URL: 'http://localhost:3000' }));

const account = {
  id: 'test',
  email: 'test@example.test',
  firstName: '',
  lastName: '',
  locale: 'fr',
  role: 'PARTICIPANT',
  status: 'INVITED',
  enrollments: [{ id: 'active' }],
};
const form = new FormData();
form.set('email', ' TEST@example.test ');

describe('participant access links', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['INVITED', 'INVITE', 'invitation'],
    ['ACTIVE', 'PASSWORD_RESET', 'reinitialiser'],
  ])('issues the right link for a %s account', async (status, purpose, route) => {
    mocks.user.findUnique.mockResolvedValue({ ...account, status });
    expect(await requestPasswordReset(undefined, form)).toEqual({ ok: true });
    expect(mocks.user.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { email: account.email },
        select: expect.objectContaining({
          enrollments: expect.objectContaining({ where: { status: 'ACTIVE' } }),
        }),
      }),
    );
    expect(mocks.authToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ userId: account.id, purpose }),
    });
    expect(mocks.send).toHaveBeenCalledTimes(1);
    const mail = mocks.send.mock.calls[0]![0];
    expect(mail.to.email).toBe(account.email);
    expect(mail.text).toContain(`http://localhost:3000/${route}/`);
    expect(mail.text).toContain('30 minutes');
    expect(mail.text).toMatch(/^Bonjour,/);
  });

  it.each(['INVITED', 'ACTIVE'])(
    'preserves the prior %s link on transport failure',
    async (status) => {
      mocks.user.findUnique.mockResolvedValue({ ...account, status });
      mocks.send.mockRejectedValueOnce(new Error('offline'));
      expect(await requestPasswordReset(undefined, form)).toEqual({ ok: true });
      expect(mocks.authToken.updateMany).not.toHaveBeenCalled();
      expect(mocks.authToken.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['unknown', null],
    ['disabled', { ...account, status: 'DISABLED' }],
    ['without an active enrollment', { ...account, enrollments: [] }],
    ['invited team member', { ...account, role: 'MENTOR' }],
  ])('gives the same public response without a link for %s', async (_, user) => {
    mocks.user.findUnique.mockResolvedValue(user);
    expect(await requestPasswordReset(undefined, form)).toEqual({ ok: true });
    expect(mocks.authToken.create).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
