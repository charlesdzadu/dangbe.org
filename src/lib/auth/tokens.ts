import { createHash, randomBytes } from 'node:crypto';
import type { AuthTokenPurpose, Prisma } from '@prisma/client';
import { prisma } from '@/lib/db/prisma';

type Tx = Prisma.TransactionClient;

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const RESET_TTL_MS = 30 * 60 * 1000;

/** 32 random bytes, URL-safe: what goes in the link and the cookie. */
export function generateToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only the hash is stored, so a database read never yields a usable token. */
export function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/** Publish only after the transport accepts the message. A failed delivery
 * must never revoke the last working link. Serialize rotations per account. */
export async function publishAuthToken(userId: string, purpose: AuthTokenPurpose, raw: string, ttlMs: number) {
  await prisma.$transaction(async tx => {
    const status = purpose === 'INVITE' ? 'INVITED' : 'ACTIVE';
    const users = await tx.$queryRaw<{id:string}[]>`
      SELECT id FROM users WHERE id = ${userId} AND status::text = ${status} FOR UPDATE`;
    if (!users.length) return;
    await tx.authToken.updateMany({ where: { userId, purpose, consumedAt: null }, data: { consumedAt: new Date() } });
    await tx.authToken.create({
      data: { userId, purpose, tokenHash: hashToken(raw), expiresAt: new Date(Date.now() + ttlMs) },
    });
  });
}

/** The token's user, if it is live. Does not consume it (see `consumeAuthToken`). */
export async function peekAuthToken(purpose: AuthTokenPurpose, raw: string) {
  if (!raw || raw.length > 128) return null;
  const token = await prisma.authToken.findUnique({ where: { tokenHash: hashToken(raw) }, include: { user: true } });
  if (!token || token.purpose !== purpose || token.consumedAt || token.expiresAt < new Date()) return null;
  if (token.user.status !== (purpose === 'INVITE' ? 'INVITED' : 'ACTIVE')) return null;
  if (purpose === 'INVITE' && token.user.role === 'PARTICIPANT') {
    const active = await prisma.enrollment.findFirst({ where: { userId: token.userId, status: 'ACTIVE' }, select: { id: true } });
    if (!active) return null;
  }
  return token;
}

/** Only the first submission of a still-live link may change the password. */
export async function consumeAuthToken(tx: Tx, tokenId: string) {
  const now = new Date();
  const result = await tx.authToken.updateMany({
    where: { id: tokenId, consumedAt: null, expiresAt: { gt: now } },
    data: { consumedAt: now },
  });
  return result.count === 1;
}
