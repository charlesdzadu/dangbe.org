import { describe, expect, it } from 'vitest';
import { MICROSOFT_RESOURCES, PILOT_COURSES } from '../pilot';
import { trackCourses } from '../progress';
import { meetingSchema, progressSchema } from '../validation/progress';

describe('pilot curriculum', () => {
  it('lists the four required courses, the optional selection and separate meeting activity', () => {
    expect(PILOT_COURSES.map((c) => [c.title, c.estimatedHours, c.isRequired])).toEqual([
      ['Unlock Your English', 15, true],
      ['Digital Literacy', 20, true],
      ['Développer sa pensée critique', 21, true],
      ['Résolution de problèmes', 20, true],
      ['Penser critique', 23, false],
    ]);
    expect(
      PILOT_COURSES.filter((c) => c.isRequired).reduce((h, c) => h + c.estimatedHours, 0),
    ).toBe(76);
    expect(new Set(PILOT_COURSES.map((c) => new URL(c.url).href)).size).toBe(5);
    const enrollmentId = 'd42a1881-840c-49d6-8d23-45b0502d24c0';
    for (const attended of ['0', '1', '2', '3'])
      expect(meetingSchema.safeParse({ enrollmentId, attended }).success).toBe(true);
    for (const attended of ['-1', '4', '1.5', ''])
      expect(meetingSchema.safeParse({ enrollmentId, attended }).success).toBe(false);
  });

  it('keeps the French downloads as resources within the Microsoft course', () => {
    const files = MICROSOFT_RESOURCES.map(({ url }) => new URL(url).pathname.split('/').pop());
    expect(files).toHaveLength(7);
    for (let i = 0; i < 6; i++) expect(files[i]).toMatch(new RegExp(`^fr_0${i + 1}_.+\\.zip$`));
    expect(files[6]).toBe('fr_transcript-files.zip');
  });
});

const dates = { startDate: new Date('2027-03-01'), endDate: new Date('2027-03-10') };
const half = new Date('2027-03-06');
const course = {
  course: { estimatedHours: 20 },
  status: 'IN_PROGRESS',
  progressPercent: 50,
  completedAt: null,
  validationStatus: 'NONE',
  isRequired: true,
  isLegacy: false,
} as const;
const complete = {
  ...course,
  status: 'COMPLETED',
  completedAt: half,
  progressPercent: null,
  validationStatus: 'PENDING',
} as const;
const enrollment = { status: 'ACTIVE', progress: [course] };

describe('indicative course pace', () => {
  it('weights declarations by hours, separately from proof review', () => {
    const progress = [
      course,
      { ...complete, course: { estimatedHours: 10 } },
      { ...complete, course: { estimatedHours: 10 }, validationStatus: 'VALIDATED' as const },
      { ...complete, isLegacy: true },
      { ...complete, isRequired: false, validationStatus: 'VALIDATED' as const },
    ];
    expect(trackCourses({ ...enrollment, progress }, dates, half)).toMatchObject({
      hours: 40,
      required: 3,
      declared: 2,
      validated: 1,
      ongoing: 1,
      pending: 1,
      historicalPending: 1,
      reportedPct: 75,
      approvedPct: 25,
      expectedPct: 50,
      pace: 'onTrack',
    });
  });

  it('uses configured start and inclusive end dates, even for a one-day cohort', () => {
    const pace = (day: string) => trackCourses(enrollment, dates, new Date(day));
    expect(pace('2027-02-28')).toMatchObject({ pace: 'upcoming', expectedPct: 0 });
    expect(pace('2027-03-01')).toMatchObject({ expectedPct: 0 });
    expect(pace('2027-03-06')).toMatchObject({ pace: 'onTrack', expectedPct: 50 });
    expect(pace('2027-03-10T23:59:59Z')).toMatchObject({ pace: 'behind', expectedPct: 99 });
    expect(pace('2027-03-11')).toMatchObject({ pace: 'overdue', expectedPct: 100 });
    expect(
      trackCourses(enrollment, { startDate: half, endDate: half }, new Date('2027-03-06T12:00Z'))
        .expectedPct,
    ).toBe(50);
  });

  it('reports whether the declaration met the deadline regardless of later verification', () => {
    const now = new Date('2027-03-12');
    expect(trackCourses({ ...enrollment, progress: [complete] }, dates, now)).toMatchObject({
      pace: 'onTime',
      approvedPct: 0,
      reportedPct: 100,
    });
    expect(
      trackCourses({ ...enrollment, progress: [{ ...complete, completedAt: now }] }, dates, now)
        .pace,
    ).toBe('late');
  });

  it('distinguishes missing percentages, closed enrollments and absent work', () => {
    expect(
      trackCourses({ ...enrollment, progress: [{ ...course, progressPercent: null }] }, dates, half)
        .pace,
    ).toBe('unknown');
    expect(
      trackCourses({ ...enrollment, progress: [{ ...complete, isRequired: false }] }, dates, half)
        .pace,
    ).toBe('unavailable');
    expect(trackCourses({ ...enrollment, status: 'PAUSED' }, dates, half).pace).toBe('paused');
    expect(trackCourses({ ...enrollment, status: 'DROPPED' }, dates, half).pace).toBe('dropped');
    expect(trackCourses(enrollment, { ...dates, endDate: new Date('2027-02-20') }, half).pace).toBe(
      'unavailable',
    );
  });
});

describe('historical outcomes', () => {
  const old = { ...complete, validationStatus: 'VALIDATED' as const, isLegacy: true };
  const blank = { ...course, status: 'NOT_STARTED' as const, progressPercent: null };

  it('retains the result of a completed enrollment, even after the deadline', () => {
    for (const progress of [[old], [old, blank]]) {
      expect(
        trackCourses({ status: 'COMPLETED', progress }, dates, new Date('2027-05-10')),
      ).toMatchObject({
        historicalResult: true,
        reportedPct: 100,
        approvedPct: 100,
        pace: 'closed',
        expectedPct: null,
      });
    }
  });

  it('does not give credit for unrelated material in an active pathway', () => {
    expect(trackCourses({ status: 'ACTIVE', progress: [old, blank] }, dates, half)).toMatchObject({
      historicalResult: false,
      reportedPct: 0,
      approvedPct: 0,
      required: 1,
    });
  });

  it.each([
    'https://[invalid',
    'https:///',
    'https://user:pass@example.test',
    'http://example.test',
  ])('rejects invalid proof %s', (proofUrl) => {
    expect(
      progressSchema.safeParse({
        courseProgressId: 'd42a1881-840c-49d6-8d23-45b0502d24c0',
        status: 'COMPLETED',
        proofUrl,
      }).success,
    ).toBe(false);
  });
});
