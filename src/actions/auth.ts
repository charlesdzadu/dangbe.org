'use server';

import { redirect } from 'next/navigation';
import { parseForm, type ActionResult } from '@/lib/action-result';
import { logActivity } from '@/lib/activity';
import { loginDestination, requireUser } from '@/lib/auth/guards';
import { hashPassword, verifyPassword } from '@/lib/auth/password';
import { createSession, currentSessionToken, destroySession, revokeAllSessions } from '@/lib/auth/session';
import { RESET_TTL_MS, consumeAuthToken, generateToken, publishAuthToken, peekAuthToken } from '@/lib/auth/tokens';
import { prisma } from '@/lib/db/prisma';
import { sendMail } from '@/lib/email/send';
import { passwordReset } from '@/lib/email/templates/application';
import { SITE_URL } from '@/lib/links';
import { changePasswordSchema, forgotSchema, loginSchema, profileSchema, setPasswordSchema } from '@/lib/validation/auth';

/** Email + password. The compare always runs, so a missing account costs the same time. */
export async function login(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const parsed = parseForm(loginSchema, formData);
  if (!parsed.ok) return { ok: false, fieldErrors: parsed.fieldErrors };
  const { email, password, next } = parsed.data;

  const user = await prisma.user.findUnique({ where: { email } });
  const ok = await verifyPassword(password, user?.passwordHash);
  if (!user || !ok) return { ok: false, formError: 'invalid' };
  if (user.status === 'DISABLED') return { ok: false, formError: 'disabled' };
  if (user.status === 'INVITED' || !user.passwordHash) return { ok: false, formError: 'invited' };

  await prisma.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    await tx.enrollment.updateMany({ where: { userId: user.id, status: 'ACTIVE' }, data: { lastActivityAt: new Date() } });
    await logActivity(tx, { type: 'LOGIN', actorId: user.id, subjectUserId: user.id });
  });
  await createSession(user.id);
  redirect(loginDestination(user.role, next));
}

export async function logout(): Promise<void> {
  await destroySession();
  redirect('/connexion');
}

/** One public form for recovery and the first access of an enrolled participant. */
export async function requestPasswordReset(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const parsed = parseForm(forgotSchema, formData);
  if (!parsed.ok) return { ok: false, fieldErrors: parsed.fieldErrors };
  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email },
    select: {
      id: true, email: true, status: true, role: true, locale: true, firstName: true, lastName: true,
      enrollments: { where: { status: 'ACTIVE' }, select: { id: true }, take: 1 },
    },
  });
  const firstAccess = user?.status === 'INVITED' && user.role === 'PARTICIPANT' && user.enrollments.length > 0;
  if (user && (user.status === 'ACTIVE' || firstAccess)) {
    const raw = generateToken();
    await logActivity(prisma, { type: 'PASSWORD_RESET_REQUESTED', actorId: user.id, subjectUserId: user.id });
    try {
      const url = `${SITE_URL}/${firstAccess ? 'invitation' : 'reinitialiser'}/${raw}`;
      const mail = passwordReset({ firstName: user.firstName, url, locale: user.locale, expiresMinutes: RESET_TTL_MS / 60000, firstAccess });
      const outcome = await sendMail({ to: { email: user.email, name: `${user.firstName} ${user.lastName}` }, ...mail, tags: [firstAccess ? 'invitation' : 'password-reset'] });
      await publishAuthToken(user.id, firstAccess ? 'INVITE' : 'PASSWORD_RESET', raw, RESET_TTL_MS);
      await prisma.activityLog.create({ data: { type: 'EMAIL_SENT', subjectUserId: user.id, payload: outcome } });
    } catch (error) {
      await prisma.activityLog.create({ data: { type: 'EMAIL_FAILED', subjectUserId: user.id, payload: { message: String(error) } } });
    }
  }
  return { ok: true };
}

export async function resetPassword(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return setPasswordFromLink('PASSWORD_RESET', formData);
}

/** An invitation link: first password, INVITED → ACTIVE, signed in. */
export async function acceptInvitation(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  return setPasswordFromLink('INVITE', formData);
}

async function setPasswordFromLink(purpose: 'INVITE' | 'PASSWORD_RESET', formData: FormData): Promise<ActionResult> {
  const parsed = parseForm(setPasswordSchema, formData);
  if (!parsed.ok) return { ok: false, fieldErrors: parsed.fieldErrors };
  const token = await peekAuthToken(purpose, parsed.data.token);
  if (!token) return { ok: false, formError: 'invalidToken' };
  const passwordHash = await hashPassword(parsed.data.password);
  const { userId } = token;
  const accepted = await prisma.$transaction(async (tx) => {
    // Serialize against rotation and status changes while the password is hashed.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    if (purpose === 'INVITE' && token.user.role === 'PARTICIPANT') {
      const active = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM enrollments WHERE user_id = ${userId} AND status = 'ACTIVE'
        ORDER BY id LIMIT 1 FOR UPDATE`;
      if (!active.length) return false;
    }
    if (!(await consumeAuthToken(tx, token.id))) return false;
    const now = new Date();
    const updated = await tx.user.updateMany({
      where: { id: userId, role: token.user.role, status: purpose === 'INVITE' ? 'INVITED' : 'ACTIVE' },
      data: { passwordHash, status: 'ACTIVE', lastLoginAt: now },
    });
    if (!updated.count) return false;
    await tx.session.deleteMany({ where: { userId } });
    await tx.enrollment.updateMany({ where: { userId, status: 'ACTIVE' }, data: { lastActivityAt: now } });
    if (purpose === 'INVITE') await logActivity(tx, { type: 'INVITE_ACCEPTED', actorId: userId, subjectUserId: userId });
    return true;
  });
  if (!accepted) return { ok: false, formError: 'invalidToken' };
  await createSession(userId);
  redirect(loginDestination(token.user.role));
}

export async function updateProfile(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = parseForm(profileSchema, formData);
  if (!parsed.ok) return { ok: false, fieldErrors: parsed.fieldErrors };
  const d = parsed.data;
  await prisma.user.update({ where: { id: user.id }, data: { firstName: d.firstName, lastName: d.lastName, phone: d.phone ?? null, locale: d.locale } });
  return { ok: true };
}

export async function changePassword(_prev: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const user = await requireUser();
  const parsed = parseForm(changePasswordSchema, formData);
  if (!parsed.ok) return { ok: false, fieldErrors: parsed.fieldErrors };
  const row = await prisma.user.findUnique({ where: { id: user.id } });
  if (!(await verifyPassword(parsed.data.currentPassword, row?.passwordHash))) {
    return { ok: false, fieldErrors: { currentPassword: ['invalid'] } };
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(parsed.data.password) } });
  await revokeAllSessions(user.id, await currentSessionToken());
  return { ok: true };
}
