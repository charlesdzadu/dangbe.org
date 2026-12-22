/** The rows the cohort dashboard counts — a subset of CourseProgress. */
export type ProgressRow = {
  isRequired: boolean;
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  validationStatus: 'NONE' | 'PENDING' | 'VALIDATED' | 'REJECTED';
};

export type ProgressSummary = {
  required: number;
  declared: number;
  validated: number;
  pending: number;
  /** validated / required, 0–100. */
  pct: number;
  /** declared / required, 0–100. */
  declaredPct: number;
};

export function computeProgress(rows: readonly ProgressRow[]): ProgressSummary {
  const required = rows.filter((r) => r.isRequired);
  const declared = required.filter((r) => r.status === 'COMPLETED').length;
  const validated = required.filter((r) => r.validationStatus === 'VALIDATED').length;
  const pending = rows.filter((r) => r.validationStatus === 'PENDING').length;
  const pct = required.length === 0 ? 0 : Math.round((validated / required.length) * 100);
  const declaredPct = required.length === 0 ? 0 : Math.round((declared / required.length) * 100);
  return { required: required.length, declared, validated, pending, pct, declaredPct };
}

export const INACTIVE_AFTER_DAYS = 14;

export function isInactive(lastActivityAt: Date | null, now = new Date()): boolean {
  if (!lastActivityAt) return true;
  const ms = now.getTime() - lastActivityAt.getTime();
  return ms > INACTIVE_AFTER_DAYS * 24 * 60 * 60 * 1000;
}

type TrackedRow = ProgressRow & {
  progressPercent: number | null;
  completedAt: Date | null;
  isLegacy: boolean;
  course: { estimatedHours: number };
};

export const paceLabels = {
  upcoming: 'Avant le début',
  onTrack: 'Dans le rythme',
  behind: 'Sous le rythme indicatif',
  overdue: 'Échéance dépassée',
  unknown: 'Avancement à préciser',
  complete: 'Cours déclarés terminés',
  onTime: 'Cours terminés dans les délais',
  late: 'Cours terminés après échéance',
  paused: 'En pause',
  dropped: 'Parcours arrêté',
  closed: 'Parcours terminé',
  unavailable: 'Rythme non calculable',
};

/**
 * Estimated share of required course hours. No provider telemetry.
 * The end date includes the full day in Lomé (UTC). There are no per-course deadlines.
 */
export function trackCourses(
  enrollment: { status: string; progress: readonly TrackedRow[] },
  cohort: { startDate: Date; endDate: Date },
  now = new Date(),
) {
  const current = enrollment.progress.filter((r) => !r.isLegacy);
  const archived = enrollment.progress.filter(r => r.isLegacy);
  // Closed on the original curriculum. A subsequent empty template must not
  // replace its outcome. Never give the new curriculum credit for old work.
  const historicalResult = enrollment.status === 'COMPLETED' && archived.length > 0 &&
    current.every(r => r.status === 'NOT_STARTED');
  const measured = historicalResult ? archived : current;
  const summary = computeProgress(measured);
  const required = measured.filter((r) => r.isRequired);
  const ongoing = required.filter((r) => r.status === 'IN_PROGRESS');
  const unspecified = ongoing.some((r) => r.progressPercent === null);
  const hours = required.reduce((total, r) => total + r.course.estimatedHours, 0);
  const reported = required.reduce((sum, r) => {
    const percent =
      r.status === 'COMPLETED' ? 100 : r.status === 'IN_PROGRESS' ? (r.progressPercent ?? 0) : 0;
    return sum + percent * r.course.estimatedHours;
  }, 0);
  const approved = required.reduce(
    (sum, r) => sum + (r.validationStatus === 'VALIDATED' ? r.course.estimatedHours : 0),
    0,
  );
  const start = cohort.startDate.getTime();
  const end = cohort.endDate.getTime() + 86_400_000;
  const time = now.getTime();
  const valid = hours > 0 && end > start;
  const elapsed = valid ? Math.min(1, Math.max(0, (time - start) / (end - start))) : 0;
  const expectedPct = valid && enrollment.status !== 'COMPLETED' ? Math.floor(elapsed * 100) : null;
  const reportedPct = hours ? Math.floor(reported / hours) : 0;
  const approvedPct = hours ? Math.floor((100 * approved) / hours) : 0;

  function pace(): keyof typeof paceLabels {
    if (enrollment.status === 'DROPPED') return 'dropped';
    if (enrollment.status === 'PAUSED') return 'paused';
    if (enrollment.status === 'COMPLETED') return 'closed';
    if (expectedPct === null) return 'unavailable';
    if (time < start) return 'upcoming';
    if (summary.declared === summary.required) {
      if (required.some((r) => r.completedAt && r.completedAt.getTime() >= end)) return 'late';
      return required.every((r) => r.completedAt) ? 'onTime' : 'complete';
    }
    if (time >= end) return 'overdue';
    if (reportedPct >= expectedPct) return 'onTrack';
    return unspecified ? 'unknown' : 'behind';
  }
  const status = pace();
  return {
    ...summary,
    historicalResult,
    pending: historicalResult ? 0 : summary.pending,
    historicalPending: archived.filter(r => r.validationStatus === 'PENDING').length,
    hours,
    ongoing: ongoing.length,
    unspecified,
    reportedPct,
    approvedPct,
    expectedPct,
    pace: status,
    label: paceLabels[status],
  };
}

export type CourseTracking = ReturnType<typeof trackCourses>;
