import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { parseForm } from '../action-result';
import { enrollByEmail } from '../admission';
import { enrollParticipantsSchema } from '../validation/cohort';

const cohortId = 'd42a1881-840c-49d6-8d23-45b0502d24c0';

describe('email enrollment', () => {
  it('normalizes pasted addresses and deduplicates before counting', () => {
    const emails = ' A@EXAMPLE.test, b@example.test;\nc@example.test\tA@example.test ';
    expect(enrollParticipantsSchema.parse({ cohortId, emails }).emails).toEqual([
      'a@example.test',
      'b@example.test',
      'c@example.test',
    ]);
  });

  it('returns the invalid entries so the administrator can correct the whole batch', () => {
    const form = new FormData();
    form.set('cohortId', cohortId);
    form.set('emails', 'ok@example.test, wrong, missing@');
    expect(parseForm(enrollParticipantsSchema, form)).toMatchObject({
      ok: false,
      fieldErrors: { 'emails.invalid': ['wrong', 'missing@'] },
    });
  });

  it('rejects empty and oversized batches', () => {
    const tooMany = Array.from({ length: 101 }, (_, i) => `p${i}@example.test`).join('\n');
    for (const emails of [' , ; ', tooMany]) {
      expect(enrollParticipantsSchema.safeParse({ cohortId, emails }).success).toBe(false);
    }
  });

  it('only copies the template for newly enrolled participants', async () => {
    const users = [
      { id: 'new', email: 'new@example.test', status: 'INVITED', role: 'PARTICIPANT' },
      { id: 'existing', email: 'existing@example.test', status: 'ACTIVE', role: 'PARTICIPANT' },
      { id: 'team', email: 'team@example.test', status: 'ACTIVE', role: 'MENTOR' },
      { id: 'off', email: 'off@example.test', status: 'DISABLED', role: 'PARTICIPANT' },
    ];
    const item = { courseId: 'course', competencyId: 'skill', isRequired: false, sortOrder: 3 };
    const tx = {
      $queryRaw: vi.fn(),
      cohort: {
        findUnique: vi
          .fn()
          .mockResolvedValue({ status: 'PLANNED', pathwayTemplate: { items: [item] } }),
      },
      user: { createMany: vi.fn(), findMany: vi.fn().mockResolvedValue(users) },
      enrollment: {
        createManyAndReturn: vi.fn().mockResolvedValue([{ id: 'enrollment', userId: 'new' }]),
      },
      courseProgress: { createMany: vi.fn() },
      activityLog: { createMany: vi.fn() },
    };
    const result = await enrollByEmail(
      tx as unknown as Prisma.TransactionClient,
      cohortId,
      users.map((u) => u.email),
      'admin',
    );
    expect(result).toEqual({
      added: 1,
      existing: 1,
      excluded: ['team@example.test', 'off@example.test'],
    });
    expect(tx.user.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
    expect(tx.enrollment.createManyAndReturn).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: [
          { cohortId, userId: 'new' },
          { cohortId, userId: 'existing' },
        ],
      }),
    );
    expect(tx.courseProgress.createMany).toHaveBeenCalledWith({
      data: [{ enrollmentId: 'enrollment', ...item }],
    });
    expect(tx.activityLog.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ actorId: 'admin', subjectUserId: 'new' })],
    });
  });

  it.each([
    ['ARCHIVED', 'closed'],
    ['COMPLETED', 'closed'],
    ['ACTIVE', 'emptyTemplate'],
  ])('refuses a %s cohort without usable courses', async (status, code) => {
    const tx = {
      $queryRaw: vi.fn(),
      cohort: { findUnique: vi.fn().mockResolvedValue({ status, pathwayTemplate: { items: [] } }) },
    };
    await expect(
      enrollByEmail(
        tx as unknown as Prisma.TransactionClient,
        cohortId,
        ['p@example.test'],
        'admin',
      ),
    ).rejects.toMatchObject({ code });
  });
});
