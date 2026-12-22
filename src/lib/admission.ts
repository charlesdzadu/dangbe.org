import type { Application, PathwayTemplateItem, Prisma } from '@prisma/client';
import { PILOT_COHORT, PILOT_TEMPLATE, PILOT_COURSES } from './pilot';
import { logActivity } from './activity';
import { generateToken } from './auth/tokens';

type Tx = Prisma.TransactionClient;

export class AdmissionError extends Error {
  constructor(public readonly code: 'alreadyEnrolled' | 'teamEmail' | 'cohortNotFound' | 'closed' | 'emptyTemplate') {
    super(code);
  }
}

async function cohortWithCourses(tx: Tx, id: string) {
  // Hold the cohort through enrollment AND assignment. A waiting reader must
  // fetch the template in a new statement after the exclusive lock is released.
  await tx.$queryRaw`SELECT id FROM cohorts WHERE id = ${id} FOR SHARE`;
  return tx.cohort.findUnique({
    where: { id },
    include: { pathwayTemplate: { include: { items: { orderBy: { sortOrder: 'asc' } } } } },
  });
}

function initialProgress(enrollmentId: string, items: PathwayTemplateItem[]) {
  return items.map(({ courseId, competencyId, isRequired, sortOrder }) => ({
    enrollmentId, courseId, competencyId, isRequired, sortOrder,
  }));
}

/** Lock in the same order as syncPilot. Closed historical enrollments have
 * no current assignments until a team member explicitly reopens them. */
export async function changeEnrollmentStatus(tx: Tx, enrollmentId: string, status: 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'DROPPED') {
  const { cohortId } = await tx.enrollment.findUniqueOrThrow({
    where: { id: enrollmentId }, select: { cohortId: true },
  });
  await tx.$queryRaw`SELECT id FROM cohorts WHERE id = ${cohortId} FOR SHARE`;
  const row = await tx.enrollment.update({
    where: { id: enrollmentId, cohortId },
    data: { status, completedAt: status === 'COMPLETED' ? new Date() : null },
  });
  if (status === 'COMPLETED') return row;

  const cohort = await tx.cohort.findUniqueOrThrow({
    where: { id: cohortId }, select: { slug: true, pathwayTemplate: { select: { id: true, slug: true } } },
  });
  const template = cohort.pathwayTemplate;
  if (cohort.slug !== PILOT_COHORT || template.slug !== PILOT_TEMPLATE) return row;

  const items = await tx.pathwayTemplateItem.findMany({
    where: { templateId: template.id }, orderBy: { sortOrder: 'asc' },
    include: { course: { select: { slug: true } }, competency: { select: { slug: true } } },
  });
  if (items.length !== PILOT_COURSES.length || items.some((item, index) => {
    const expected = PILOT_COURSES[index];
    return item.sortOrder !== index || item.course.slug !== expected?.slug ||
      item.isRequired !== expected.isRequired || item.competency.slug !== expected.competency;
  })) throw new Error('Modèle pilote incompatible. Changement de statut annulé.');

  await tx.courseProgress.createMany({ data: initialProgress(enrollmentId, items), skipDuplicates: true });
  const assigned = await tx.courseProgress.findMany({ where: { enrollmentId, isLegacy: false }, orderBy: { sortOrder: 'asc' } });
  if (assigned.length !== items.length || assigned.some((a, i) => {
    const item = items[i];
    return !item || a.courseId !== item.courseId || a.competencyId !== item.competencyId ||
      a.sortOrder !== item.sortOrder || a.isRequired !== item.isRequired;
  })) throw new Error('Affectations incompatibles. Changement de statut annulé.');
  return row;
}

/** Already approved outside DANGBE. Only new enrollments get a course snapshot. */
export async function enrollByEmail(tx: Tx, cohortId: string, emails: string[], actorId: string) {
  const cohort = await cohortWithCourses(tx, cohortId);
  if (!cohort) throw new AdmissionError('cohortNotFound');
  if (cohort.status !== 'PLANNED' && cohort.status !== 'ACTIVE') throw new AdmissionError('closed');
  const { items } = cohort.pathwayTemplate;
  if (!items.length) throw new AdmissionError('emptyTemplate');

  // An email is sufficient. Names can be completed in the participant's profile.
  await tx.user.createMany({
    data: emails.map((email) => ({ email, firstName: '', lastName: '', role: 'PARTICIPANT', status: 'INVITED' })),
    skipDuplicates: true,
  });
  const users = await tx.user.findMany({
    where: { email: { in: emails } },
    select: { id: true, role: true, status: true, email: true },
  });
  const participants = users.filter((u) => u.role === 'PARTICIPANT' && u.status !== 'DISABLED');
  const excluded = users.filter((u) => u.role !== 'PARTICIPANT' || u.status === 'DISABLED').map((u) => u.email);
  const added = await tx.enrollment.createManyAndReturn({
    data: participants.map(({ id }) => ({ userId: id, cohortId })),
    select: { id: true, userId: true },
    skipDuplicates: true,
  });
  if (added.length) {
    await tx.courseProgress.createMany({ data: added.flatMap(({ id }) => initialProgress(id, items)) });
    await tx.activityLog.createMany({
      data: added.map(({ id, userId }) => ({
        type: 'PARTICIPANT_ADMITTED', actorId, enrollmentId: id, subjectUserId: userId, payload: { cohortId, source: 'email' },
      })),
    });
  }
  return { added: added.length, existing: participants.length - added.length, excluded };
}

/**
 * Turns an application into a participant of a cohort, inside the caller's
 * transaction: the account (or the existing one), the enrollment, and one
 * CourseProgress row per item of the cohort's template — materialised now,
 * so editing the template later never rewrites a running cohort.
 */
export async function admitToCohort(
  tx: Tx,
  args: { application: Application; cohortId: string; mentorId?: string | null; actorId: string; notes?: string | null },
) {
  const { application } = args;
  const cohort = await cohortWithCourses(tx, args.cohortId);
  if (!cohort) throw new AdmissionError('cohortNotFound');

  let user = await tx.user.findUnique({ where: { email: application.email } });
  if (user && user.role !== 'PARTICIPANT') throw new AdmissionError('teamEmail');
  if (!user) {
    user = await tx.user.create({
      data: {
        email: application.email,
        firstName: application.firstName,
        lastName: application.lastName,
        phone: application.phone,
        role: 'PARTICIPANT',
        status: 'INVITED',
        locale: application.locale,
      },
    });
  }

  const already = await tx.enrollment.findUnique({ where: { userId_cohortId: { userId: user.id, cohortId: cohort.id } } });
  if (already) throw new AdmissionError('alreadyEnrolled');

  const enrollment = await tx.enrollment.create({
    data: { userId: user.id, cohortId: cohort.id, mentorId: args.mentorId ?? null, status: 'ACTIVE' },
  });
  await tx.courseProgress.createMany({ data: initialProgress(enrollment.id, cohort.pathwayTemplate.items) });

  /* One account per application; an older application of the same person keeps its link. */
  const linked = await tx.application.findFirst({ where: { userId: user.id }, select: { id: true } });
  await tx.application.update({
    where: { id: application.id },
    data: {
      status: 'ACCEPTED',
      decidedById: args.actorId,
      decidedAt: new Date(),
      decisionNotes: args.notes ?? null,
      ...(linked ? {} : { userId: user.id }),
    },
  });

  const needsInvite = user.status === 'INVITED' || !user.passwordHash;
  const rawToken = needsInvite ? generateToken() : null;

  await logActivity(tx, { type: 'APPLICATION_DECIDED', actorId: args.actorId, applicationId: application.id, payload: { decision: 'ACCEPTED', cohortId: cohort.id } });
  await logActivity(tx, { type: 'PARTICIPANT_ADMITTED', actorId: args.actorId, enrollmentId: enrollment.id, subjectUserId: user.id, applicationId: application.id, payload: { cohortId: cohort.id } });

  return { user, enrollment, cohort, rawToken };
}
