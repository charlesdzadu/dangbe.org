import { setEnrollmentStatus } from '@/actions/cohort';
// Opt-in, disposable local PostgreSQL database after migrations, before seeding.
import { beforeAll, afterAll, test, vi, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma as db } from '@/lib/db/prisma';
import { enrollByEmail } from '@/lib/admission';
import { inspectPilot, syncPilot } from '../prisma/pilot';
import { LEGACY_SHORT_ITEMS } from '../prisma/seed-data';
import { trackCourses } from '@/lib/progress';
import { proofVersion } from '@/lib/proof-version';
import { participantEnrollments, pendingProofs } from '@/lib/queries/participant';
import { validateProof, upsertCourseProgress } from '@/actions/progress';
import { createEvaluation } from '@/actions/evaluation';
import { acceptInvitation, requestPasswordReset } from '@/actions/auth';
import { generateToken, publishAuthToken, peekAuthToken } from '@/lib/auth/tokens';

const mocks = vi.hoisted(() => ({
  role: vi.fn(),
  session: vi.fn(),
  send: vi.fn().mockResolvedValue({ transport: 'console' }),
  hash: vi.fn().mockResolvedValue('test-only'),
}));
vi.mock('@/lib/auth/guards', () => ({
  requireRole: mocks.role,
  loginDestination: () => '/espace',
}));
vi.mock('@/lib/auth/session', () => ({ createSession: mocks.session }));
vi.mock('@/lib/auth/password', () => ({ hashPassword: mocks.hash }));
vi.mock('@/lib/email/send', () => ({ sendMail: mocks.send }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: () => {
    throw new Error('signed-in');
  },
}));

const cohortId = randomUUID(),
  templateId = randomUUID(),
  adminId = randomUUID();
const txOptions = { timeout: 15000, isolationLevel: 'ReadCommitted' as const };
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const enroll = (tx: Prisma.TransactionClient, email: string) =>
  enrollByEmail(tx, cohortId, [email], adminId);
const invitation = (token: string) =>
  form({ token, password: 'test-only-fixture', confirm: 'test-only-fixture' });
const account = (email: string) =>
  db.user.findUniqueOrThrow({
    where: { email },
    include: { enrollments: { include: { progress: true } } },
  });

beforeAll(async () => {
  const url = new URL(process.env.DATABASE_URL!);
  if (
    process.env.DANGBE_PG_TEST !== '1' ||
    url.hostname !== '127.0.0.1' ||
    !/^\/dangbe_test_[a-z0-9_]+$/.test(url.pathname) ||
    url.search ||
    process.env.RESEND_API_KEY
  ) {
    throw new Error('Only an isolated local test database with email disabled is supported.');
  }
  expect(await db.user.count()).toBe(0);
  expect(await db.cohort.count()).toBe(0);
  await db.user.create({
    data: {
      id: adminId,
      email: 'admin@example.test',
      firstName: '',
      lastName: '',
      role: 'ADMIN',
      status: 'ACTIVE',
    },
  });
  await db.pathwayTemplate.create({
    data: {
      id: templateId,
      slug: 'parcours-court',
      name: 'Initial',
      type: 'SHORT',
      isDefault: true,
      targetWeeks: 12,
    },
  });
  for (const [sortOrder, [skill, slug]] of LEGACY_SHORT_ITEMS.entries()) {
    const competency = await db.competency.create({
      data: { slug: skill, nameFr: skill, nameEn: skill },
    });
    const course = await db.courseResource.create({
      data: {
        slug,
        title: slug,
        provider: 'test',
        language: 'fr',
        url: 'https://example.test',
        estimatedHours: 10,
      },
    });
    await db.pathwayTemplateItem.create({
      data: { templateId, courseId: course.id, competencyId: competency.id, sortOrder },
    });
  }
  await db.cohort.create({
    data: {
      id: cohortId,
      slug: 'pilote-2026',
      name: 'test',
      pathwayTemplateId: templateId,
      pathwayType: 'SHORT',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-04-01'),
      status: 'ACTIVE',
    },
  });
  mocks.role.mockResolvedValue({ id: adminId });
});
afterAll(async () => {
  await db.$disconnect();
});

// Wait for a real PostgreSQL lock conflict, not a scheduling assumption.
async function waitForBlock(pid: number) {
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    const [state] = await db.$queryRaw<
      { waiting: boolean }[]
    >`SELECT cardinality(pg_blocking_pids(${pid}::int)) > 0 AS waiting`;
    if (state?.waiting) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('Expected lock was not observed');
}
function signal() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}
async function backend(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
  return row!.pid;
}

test('admissions on both sides of a sync, stale decisions and historical completion', async () => {
  const email = 'before@example.test',
    closed = 'closed@example.test';
  await db.$transaction((tx) => enrollByEmail(tx, cohortId, [email, closed], adminId));
  const completed = (await account(closed)).enrollments[0]!;
  await db.enrollment.update({
    where: { id: completed.id },
    data: { status: 'COMPLETED', completedAt: new Date('2026-03-12') },
  });
  await db.courseProgress.updateMany({
    where: { enrollmentId: completed.id },
    data: {
      status: 'COMPLETED',
      validationStatus: 'VALIDATED',
      proofType: 'LINK',
      proofUrl: 'https://example.test/closed',
      completedAt: new Date('2026-03-12'),
    },
  });
  const user = await account(email);
  const id = user.enrollments[0]!.progress[0]!.id;
  const submit = async (suffix: string) => {
    mocks.role.mockResolvedValueOnce(user);
    expect(
      await upsertCourseProgress(
        undefined,
        form({
          courseProgressId: id,
          status: 'COMPLETED',
          proofUrl: 'https://example.test/' + suffix,
        }),
      ),
    ).toEqual({ ok: true });
    return db.courseProgress.findUniqueOrThrow({ where: { id } });
  };
  const a = await submit('a');
  const stale = form({
    courseProgressId: id,
    decision: 'VALIDATED',
    proofVersion: proofVersion(a),
  });
  const b = await submit('b');
  expect((await validateProof(undefined, stale)).ok).toBe(false);

  const admitted = signal(),
    resume = signal(),
    began = signal(),
    switched = signal(),
    finish = signal(),
    registering = signal();
  let syncPid = 0,
    newPid = 0;
  const first = db.$transaction(async (tx) => {
    await enroll(tx, 'during@example.test');
    admitted.release();
    await resume.wait;
  }, txOptions);
  await admitted.wait;
  const sync = db.$transaction(async (tx) => {
    syncPid = await backend(tx);
    began.release();
    await syncPilot(tx);
    switched.release();
    await finish.wait;
  }, txOptions);
  await began.wait;
  try {
    await waitForBlock(syncPid);
  } finally {
    resume.release();
  }
  await first;
  await Promise.race([switched.wait, sync]);
  const last = db.$transaction(async (tx) => {
    newPid = await backend(tx);
    registering.release();
    await enroll(tx, 'after@example.test');
  }, txOptions);
  await registering.wait;
  try {
    await waitForBlock(newPid);
  } finally {
    finish.release();
  }
  await Promise.all([sync, last]);
  for (const who of [email, 'during@example.test', 'after@example.test']) {
    const rows = (await account(who)).enrollments[0]!.progress;
    expect(rows.filter((r) => !r.isLegacy)).toHaveLength(5);
    expect(rows.filter((r) => !r.isLegacy && r.isRequired)).toHaveLength(4);
    expect(rows.filter((r) => r.isLegacy)).toHaveLength(who === 'after@example.test' ? 0 : 7);
  }
  const saved = await db.enrollment.findUniqueOrThrow({
    where: { id: completed.id },
    include: { progress: { include: { course: true } }, cohort: true },
  });
  expect(saved.progress).toHaveLength(7);
  expect(trackCourses(saved, saved.cohort, new Date('2027-01-01'))).toMatchObject({
    historicalResult: true,
    validated: 7,
    approvedPct: 100,
    pace: 'closed',
  });
  expect((await validateProof(undefined, stale)).ok).toBe(false);
  expect(mocks.send).not.toHaveBeenCalled();
  const [archived] = await pendingProofs();
  expect(archived).toMatchObject({
    id,
    proofUrl: b.proofUrl,
    isLegacy: true,
    validationStatus: 'PENDING',
  });
  const vote = form({
    courseProgressId: id,
    decision: 'VALIDATED',
    proofVersion: proofVersion(archived!),
  });
  const decisions = await Promise.all([
    validateProof(undefined, vote),
    validateProof(undefined, vote),
  ]);
  expect(decisions.filter((d) => d.ok)).toHaveLength(1);
  expect(mocks.send).toHaveBeenCalledTimes(1);
  expect(
    await db.courseProgress.count({ where: { isLegacy: false, validationStatus: 'VALIDATED' } }),
  ).toBe(0);
  const retired = await db.courseProgress.findFirstOrThrow({
    where: { enrollmentId: b.enrollmentId, competency: { slug: 'adaptabilite' } },
  });
  expect(
    (
      await createEvaluation(
        undefined,
        form({ enrollmentId: b.enrollmentId, competencyId: retired.competencyId, score: '4' }),
      )
    ).ok,
  ).toBe(false);
  expect(await db.evaluation.count()).toBe(0);
  expect(await db.$transaction((tx) => syncPilot(tx), txOptions)).toMatchObject({
    added: 0,
    archived: 0,
  });
  await db.$transaction(async (tx) => {
    await tx.courseProgress.update({ where: { id }, data: { isLegacy: false } });
    await expect(inspectPilot(tx)).rejects.toThrow('encore actif');
    await tx.courseProgress.update({ where: { id }, data: { isLegacy: true } });
  });
}, 25000);

test('an invitation cannot activate a dropped participant, including a drop during activation', async () => {
  const email = 'dropped@example.test';
  await db.$transaction((tx) => enroll(tx, email));
  const user = await account(email),
    id = user.enrollments[0]!.id;
  const token = generateToken();
  await publishAuthToken(user.id, 'INVITE', token, 60000);
  mocks.send.mockRejectedValueOnce(new Error('offline'));
  expect((await requestPasswordReset(undefined, form({ email }))).ok).toBe(true);
  expect(!!(await peekAuthToken('INVITE', token))).toBe(true);
  mocks.hash.mockImplementationOnce(async () => {
    await db.enrollment.update({ where: { id }, data: { status: 'DROPPED' } });
    return 'test-only';
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(await acceptInvitation(undefined, invitation(token))).toMatchObject({
      ok: false,
      formError: 'invalidToken',
    });
  }
  expect((await account(email)).status).toBe('INVITED');
  expect(mocks.session).not.toHaveBeenCalled();
  expect(
    await db.activityLog.count({ where: { subjectUserId: user.id, type: 'INVITE_ACCEPTED' } }),
  ).toBe(0);
});

test.each(['ADMIN', 'MENTOR', 'PARTICIPANT'] as const)(
  'eligible %s accepts exactly once',
  async (role) => {
    const email = role + '@example.test';
    if (role === 'PARTICIPANT') await db.$transaction((tx) => enroll(tx, email));
    else
      await db.user.create({
        data: { email, firstName: '', lastName: '', role, status: 'INVITED' },
      });
    const user = await account(email);
    const token = generateToken();
    await publishAuthToken(user.id, 'INVITE', token, 60000);
    await expect(acceptInvitation(undefined, invitation(token))).rejects.toThrow('signed-in');
    expect(mocks.session).toHaveBeenCalledWith(user.id);
    expect((await acceptInvitation(undefined, invitation(token))).ok).toBe(false);
  },
);

test('a newer pause or withdrawal does not hide an active enrollment', async () => {
  const u = await account('before@example.test'),
    active = u.enrollments[0]!;
  const other = await db.cohort.create({
    data: {
      slug: 'other',
      name: 'Other',
      pathwayType: 'SHORT',
      pathwayTemplateId: templateId,
      startDate: new Date(),
      endDate: new Date(),
    },
  });
  const next = await db.enrollment.create({
    data: { cohortId: other.id, userId: u.id, createdAt: new Date(Date.now() + 60000) },
  });
  expect((await participantEnrollments(u.id)).id).toBe(next.id);
  expect((await participantEnrollments(u.id, active.id)).id).toBe(active.id);
  await db.enrollment.update({ where: { id: next.id }, data: { status: 'PAUSED' } });
  expect((await participantEnrollments(u.id)).id).toBe(active.id);
  await db.enrollment.update({ where: { id: next.id }, data: { status: 'DROPPED' } });
  expect((await participantEnrollments(u.id, next.id)).id).toBe(active.id);
  expect((await participantEnrollments(adminId, active.id)).id).toBeUndefined();
});

async function waitUntilBlocking(tx: Prisma.TransactionClient) {
  const holder = await backend(tx);
  const deadline = Date.now() + 3500;
  while (Date.now() < deadline) {
    const [result] = await db.$queryRaw<{ blocked: boolean }[]>`
      SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE datname=current_database()
         AND ${holder}::int = ANY(pg_blocking_pids(pid))) AS blocked`;
    if (result?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  throw new Error('Expected blocked transaction');
}

test('reactivation installs exactly five assignments and preserves all original evidence', async () => {
  const u = await account('closed@example.test');
  const saved = u.enrollments[0]!;
  const original = saved.progress.sort((a, b) => a.sortOrder - b.sortOrder);
  const change = () => setEnrollmentStatus(form({ enrollmentId: saved.id, status: 'ACTIVE' }));
  expect(original).toHaveLength(7);
  const template = await db.pathwayTemplate.findUniqueOrThrow({
    where: { slug: 'parcours-court-pilote' },
  });
  await db.pathwayTemplateItem.updateMany({
    where: { templateId: template.id, sortOrder: 4 },
    data: { isRequired: true },
  });
  await expect(change()).rejects.toThrow('incompatible');
  expect((await db.enrollment.findUniqueOrThrow({ where: { id: saved.id } })).status).toBe(
    'COMPLETED',
  );
  await db.pathwayTemplateItem.updateMany({
    where: { templateId: template.id, sortOrder: 4 },
    data: { isRequired: false },
  });
  await Promise.all([change(), change()]);
  const current = await db.courseProgress.findMany({
    where: { enrollmentId: saved.id, isLegacy: false },
  });
  expect(current).toHaveLength(5);
  expect(current.filter((r) => r.isRequired)).toHaveLength(4);
  expect(
    current.every(
      (r) => r.status === 'NOT_STARTED' && !r.proofUrl && r.validationStatus === 'NONE',
    ),
  ).toBe(true);
  expect(
    await db.courseProgress.findMany({
      where: { enrollmentId: saved.id, isLegacy: true },
      orderBy: { sortOrder: 'asc' },
    }),
  ).toEqual(original);
  expect(await db.$transaction((tx) => syncPilot(tx), txOptions)).toMatchObject({
    added: 0,
    archived: 0,
  });
});

test('a declaration waits for the enrollment without locking its progress during sync', async () => {
  const u = await account('after@example.test');
  const row = u.enrollments[0]!.progress[0]!;
  let writing: ReturnType<typeof upsertCourseProgress> | undefined;
  const start = vi.fn(async (tx: Prisma.TransactionClient) => {
    mocks.role.mockResolvedValueOnce(u);
    writing = upsertCourseProgress(
      undefined,
      form({ courseProgressId: row.id, status: 'IN_PROGRESS', progressPercent: '37' }),
    );
    await waitUntilBlocking(tx);
    await tx.$queryRaw`SELECT id FROM course_progress WHERE id=${row.id} FOR UPDATE NOWAIT`;
  });
  await db.$transaction(async (tx) => {
    const scoped = new Proxy(tx, {
      get(target, key) {
        if (key !== 'cohort') return Reflect.get(target, key);
        return {
          findUnique: async (args: Prisma.CohortFindUniqueArgs) => {
            if (!start.mock.calls.length) await start(tx);
            return target.cohort.findUnique(args);
          },
        };
      },
    });
    await syncPilot(scoped);
  }, txOptions);
  expect(start).toHaveBeenCalledOnce();
  expect(await writing).toEqual({ ok: true });
  expect(
    (await db.courseProgress.findUniqueOrThrow({ where: { id: row.id } })).progressPercent,
  ).toBe(37);
}, 15000);

test('replacement between the review read and conditional write wins without an email', async () => {
  const u = await account('after@example.test'),
    id = u.enrollments[0]!.progress[0]!.id;
  const before = await db.courseProgress.update({
    where: { id },
    data: {
      status: 'COMPLETED',
      progressPercent: null,
      proofType: 'LINK',
      proofSubmittedAt: new Date(),
      proofUrl: 'https://example.test/one',
      validationStatus: 'PENDING',
    },
  });
  const data = form({
    courseProgressId: id,
    proofVersion: proofVersion(before),
    decision: 'VALIDATED',
  });
  let review: ReturnType<typeof validateProof> | undefined;
  mocks.send.mockClear();
  await db.$transaction(async (tx) => {
    await tx.courseProgress.update({
      where: { id },
      data: { proofUrl: 'https://example.test/two', updatedAt: before.updatedAt },
    });
    review = validateProof(undefined, data);
    await waitUntilBlocking(tx);
  }, txOptions);
  expect(await review).toMatchObject({ ok: false, formError: 'notPending' });
  expect((await db.courseProgress.findUniqueOrThrow({ where: { id } })).validationStatus).toBe(
    'PENDING',
  );
  expect(mocks.send).not.toHaveBeenCalled();
}, 15000);
