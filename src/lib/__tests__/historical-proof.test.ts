import { proofVersion } from '../proof-version';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { upsertCourseProgress, validateProof } from '@/actions/progress';
import { pendingProofs } from '@/lib/queries/participant';

const db = vi.hoisted(() => ({
  courseProgress: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  activityLog: { create: vi.fn() },
  requireRole: vi.fn(),
  sendMail: vi.fn(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/guards', () => ({ requireRole: db.requireRole }));
vi.mock('@/lib/email/send', () => ({ sendMail: db.sendMail }));
vi.mock('@/lib/db/prisma', () => ({
  prisma: { ...db, $transaction: (run: (tx: typeof db) => unknown) => run(db) },
}));

const row = {
  id: '3af1a88a-83a7-4a31-884f-37a46977c956',
  proofType: 'LINK' as const,
  proofUrl: 'https://example.test/a',
  proofFileKey: null,
  proofSubmittedAt: new Date('2026-11-11'),
  isLegacy: true,
  validationStatus: 'PENDING',
  status: 'COMPLETED',
  updatedAt: new Date('2026-11-12'),
  courseId: 'original',
  course: { title: 'Cours précédent' },
  enrollmentId: 'enrollment',
  enrollment: {
    userId: 'student',
    status: 'ACTIVE',
    user: { id: 'student', email: 'test@example.test', firstName: '', lastName: '' },
  },
};

function form(decision: string) {
  const data = new FormData();
  data.set('courseProgressId', row.id);
  data.set('decision', decision);
  data.set('proofVersion', proofVersion(row));
  return data;
}

describe('historical proofs', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    db.requireRole.mockResolvedValue({ id: 'mentor' });
    db.courseProgress.findUnique.mockResolvedValue(row);
    db.courseProgress.updateMany.mockResolvedValue({ count: 1 });
    db.sendMail.mockResolvedValue({ transport: 'console' });
  });

  it('keeps historical submissions in the team queue and respects mentor filtering', async () => {
    await pendingProofs();
    await pendingProofs('mentor');
    expect(db.courseProgress.findMany.mock.calls.map(([query]) => query.where)).toEqual([
      { validationStatus: 'PENDING' },
      { validationStatus: 'PENDING', enrollment: { mentorId: 'mentor' } },
    ]);
  });

  it('keeps archived declarations locked for their owner', async () => {
    db.requireRole.mockResolvedValue({ id: row.enrollment.userId });
    const data = form('VALIDATED');
    data.set('status', 'NOT_STARTED');
    expect(await upsertCourseProgress(undefined, data)).toEqual({
      ok: false,
      formError: 'notFound',
    });
    expect(db.courseProgress.updateMany).not.toHaveBeenCalled();
  });

  it.each(['VALIDATED', 'REJECTED'])(
    'applies only the manual %s decision to the original row',
    async (decision) => {
      const data = form(decision);
      data.set('note', 'Examen manuel');
      expect(await validateProof(undefined, data)).toEqual({ ok: true });
      expect(db.requireRole).toHaveBeenCalledWith('ADMIN', 'MENTOR');
      expect(db.courseProgress.updateMany).toHaveBeenCalledTimes(1);
      expect(db.courseProgress.updateMany).toHaveBeenCalledWith({
        where: {
          id: row.id,
          isLegacy: true,
          validationStatus: 'PENDING',
          status: 'COMPLETED',
          updatedAt: row.updatedAt,
          courseId: row.courseId,
          proofType: row.proofType,
          proofUrl: row.proofUrl,
          proofFileKey: null,
          proofSubmittedAt: row.proofSubmittedAt,
        },
        data: {
          validationStatus: decision,
          validatedAt: expect.any(Date),
          validatedById: 'mentor',
          validationNote: 'Examen manuel',
        },
      });
      expect(db.activityLog.create.mock.calls[0]?.[0].data.payload).toMatchObject({
        courseId: row.courseId,
        isLegacy: true,
      });
      const message = db.sendMail.mock.calls[0]?.[0].text;
      expect(message).toContain('ancien parcours');
      expect(message).not.toContain('joindre une nouvelle');
    },
  );

  it.each(['VALIDATED', 'REJECTED'])(
    'rejects stale %s decisions even if the replacement was archived',
    async (decision) => {
      const data = form(decision);
      data.set('note', 'Avis sur A');
      data.set('proofVersion', proofVersion({ ...row, isLegacy: false }));
      for (const replacement of [
        { ...row, proofUrl: 'https://example.test/b', isLegacy: false },
        { ...row, proofUrl: 'https://example.test/b' },
        { ...row, proofSubmittedAt: new Date('2026-11-13'), isLegacy: false },
        row,
      ]) {
        db.courseProgress.findUnique.mockResolvedValue(replacement);
        expect(await validateProof(undefined, data)).toMatchObject({
          ok: false,
          formError: 'notPending',
        });
      }
      data.delete('proofVersion');
      expect((await validateProof(undefined, data)).ok).toBe(false);
      expect(db.courseProgress.updateMany).not.toHaveBeenCalled();
      expect(db.activityLog.create).not.toHaveBeenCalled();
      expect(db.sendMail).not.toHaveBeenCalled();
    },
  );

  it('requires a rejection note and refuses an already reviewed proof', async () => {
    expect((await validateProof(undefined, form('REJECTED'))).ok).toBe(false);
    db.courseProgress.findUnique.mockResolvedValue({ ...row, validationStatus: 'VALIDATED' });
    expect((await validateProof(undefined, form('VALIDATED'))).ok).toBe(false);
    expect(db.courseProgress.updateMany).not.toHaveBeenCalled();
    expect(db.sendMail).not.toHaveBeenCalled();
  });

  it('does not log or notify on a conflicting decision', async () => {
    db.courseProgress.updateMany.mockResolvedValue({ count: 0 });
    expect(await validateProof(undefined, form('VALIDATED'))).toEqual({
      ok: false,
      formError: 'notPending',
    });
    expect(db.sendMail).not.toHaveBeenCalled();
    expect(db.activityLog.create).not.toHaveBeenCalled();
  });
});
