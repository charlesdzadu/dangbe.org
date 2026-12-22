import { z } from 'zod';

export const COHORT_STATUSES = ['PLANNED', 'ACTIVE', 'COMPLETED', 'ARCHIVED'] as const;
export const ENROLLMENT_STATUSES = ['ACTIVE', 'PAUSED', 'COMPLETED', 'DROPPED'] as const;

const participantEmail = z.string().max(160).pipe(z.email());

export const enrollParticipantsSchema = z.object({
  cohortId: z.uuid({ error: 'invalid' }),
  emails: z.string({ error: 'required' }).max(20000, { error: 'tooMany' })
    .transform((raw) => [...new Set(raw.toLowerCase().split(/[\s,;]+/).filter(Boolean))])
    .refine((emails) => emails.length > 0, { error: 'required' })
    .refine((emails) => emails.length <= 100, { error: 'tooMany' })
    .superRefine((emails, ctx) => {
      if (emails.length > 100) return;
      for (const email of emails) {
        if (!participantEmail.safeParse(email).success) {
          ctx.addIssue({ code: 'custom', message: 'email' });
          ctx.addIssue({ code: 'custom', path: ['invalid'], message: email });
        }
      }
    }),
});

export const cohortSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string({ error: 'required' }).trim().min(3, { error: 'tooShort' }).max(80, { error: 'tooLong' }),
    pathwayType: z.enum(['SHORT', 'MEDIUM', 'LONG'], { error: 'required' }),
    pathwayTemplateId: z.uuid({ error: 'required' }),
    startDate: z.iso.date({ error: 'invalid' }),
    endDate: z.iso.date({ error: 'invalid' }),
    status: z.enum(COHORT_STATUSES).default('PLANNED'),
    description: z.string().trim().max(1000, { error: 'tooLong' }).optional(),
  })
  .refine((d) => d.endDate >= d.startDate, { error: 'range', path: ['endDate'] });

export const assignMentorSchema = z.object({
  enrollmentId: z.uuid({ error: 'invalid' }),
  mentorId: z.uuid({ error: 'invalid' }).optional(),
});

export const enrollmentStatusSchema = z.object({
  enrollmentId: z.uuid({ error: 'invalid' }),
  status: z.enum(ENROLLMENT_STATUSES, { error: 'required' }),
});
