import { isProofUrl } from '../proof-url';
import { PILOT_MEETINGS } from '../pilot';
import { z } from 'zod';

export const PROGRESS_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED'] as const;

export const progressSchema = z
  .object({
    courseProgressId: z.uuid({ error: 'invalid' }),
    status: z.enum(PROGRESS_STATUSES, { error: 'required' }),
    progressPercent: z.string({ error: 'range' }).regex(/^[1-9]\d?$/, { error: 'range' }).transform(Number).optional(),
    proofUrl: z.string().trim().max(500, { error: 'tooLong' }).optional(),
  })
  .refine((d) => d.status === 'IN_PROGRESS' || d.progressPercent === undefined, { error: 'range', path: ['progressPercent'] })
  .refine((d) => d.status !== 'COMPLETED' || isProofUrl(d.proofUrl), { error: 'url', path: ['proofUrl'] });

export const validateProofSchema = z
  .object({
    courseProgressId: z.uuid({ error: 'invalid' }),
    proofVersion: z.string().regex(/^[a-f0-9]{64}$/),
    decision: z.enum(['VALIDATED', 'REJECTED'], { error: 'required' }),
    note: z.string().trim().max(1000, { error: 'tooLong' }).optional(),
  })
  .refine((d) => d.decision !== 'REJECTED' || (!!d.note && d.note.length > 0), { error: 'required', path: ['note'] });

export const evaluationSchema = z.object({
  enrollmentId: z.uuid({ error: 'invalid' }),
  competencyId: z.uuid({ error: 'required' }),
  score: z.coerce.number({ error: 'required' }).int({ error: 'range' }).min(1, { error: 'range' }).max(5, { error: 'range' }),
  notes: z.string().trim().max(2000, { error: 'tooLong' }).optional(),
});

export const noteSchema = z.object({
  enrollmentId: z.uuid({ error: 'invalid' }),
  body: z.string({ error: 'required' }).trim().min(1, { error: 'required' }).max(2000, { error: 'tooLong' }),
  visibleToParticipant: z.boolean().default(false),
});

export const meetingSchema = z.object({
  enrollmentId: z.uuid(),
  attended: z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(0).max(PILOT_MEETINGS)),
});
