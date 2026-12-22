import { describe, expect, it } from 'vitest';
import { computeProgress, isInactive } from '../progress';
import { progressSchema } from '../validation/progress';

describe('computeProgress', () => {
  it('counts validated over required', () => {
    const summary = computeProgress([
      { isRequired: true, status: 'COMPLETED', validationStatus: 'VALIDATED' },
      { isRequired: true, status: 'COMPLETED', validationStatus: 'PENDING' },
      { isRequired: true, status: 'IN_PROGRESS', validationStatus: 'NONE' },
      { isRequired: true, status: 'NOT_STARTED', validationStatus: 'NONE' },
      { isRequired: false, status: 'COMPLETED', validationStatus: 'VALIDATED' },
    ]);
    expect(summary).toEqual({
      required: 4,
      declared: 2,
      validated: 1,
      pending: 1,
      pct: 25,
      declaredPct: 50,
    });
  });

  it('is 0 with no required rows', () => {
    expect(computeProgress([]).pct).toBe(0);
  });
});

describe('isInactive', () => {
  it('flags 14 days of silence', () => {
    const now = new Date('2026-10-01T00:00:00Z');
    expect(isInactive(new Date('2026-09-20T00:00:00Z'), now)).toBe(false);
    expect(isInactive(new Date('2026-09-10T00:00:00Z'), now)).toBe(true);
    expect(isInactive(null, now)).toBe(true);
  });
});

describe('participant progress input', () => {
  const courseProgressId = 'a6a98679-80c8-44ad-8e29-8c7f71e1fe54';
  const inProgress = { courseProgressId, status: 'IN_PROGRESS' };

  it('accepts a partial percentage or a simple status', () => {
    expect(progressSchema.parse({ ...inProgress, progressPercent: '43' }).progressPercent).toBe(43);
    expect(progressSchema.parse(inProgress).progressPercent).toBeUndefined();
  });

  it.each(['0', '-1', '2.5', '100', 'abc'])('rejects %s as partial progress', (progressPercent) => {
    expect(progressSchema.safeParse({ ...inProgress, progressPercent }).success).toBe(false);
  });

  it('keeps completion separate from partial progress and requires a proof link', () => {
    const completed = { courseProgressId, status: 'COMPLETED' };
    const withProof = { ...completed, proofUrl: 'https://proof.example.test/course' };
    expect(progressSchema.safeParse(completed).success).toBe(false);
    expect(progressSchema.safeParse({ ...withProof, progressPercent: '50' }).success).toBe(false);
    expect(progressSchema.safeParse(withProof).success).toBe(true);
  });
});
