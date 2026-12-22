import { createHash } from 'node:crypto';
import type { CourseProgress } from '@prisma/client';

type Submission = Pick<
  CourseProgress,
  | 'id'
  | 'courseId'
  | 'proofType'
  | 'proofUrl'
  | 'proofFileKey'
  | 'proofSubmittedAt'
  | 'updatedAt'
  | 'isLegacy'
>;

/** Bind a decision to what the reviewer saw, including its historical context. */
export function proofVersion(row: Submission) {
  return createHash('sha256')
    .update(
      JSON.stringify([
        row.id,
        row.courseId,
        row.proofType,
        row.proofUrl,
        row.proofFileKey,
        row.proofSubmittedAt,
        row.updatedAt,
        row.isLegacy,
      ]),
    )
    .digest('hex');
}
