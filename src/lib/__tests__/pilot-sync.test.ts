import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { inspectPilot, PilotConflict, syncPilot } from '../../../prisma/pilot';
import { LEGACY_SHORT_ITEMS } from '../../../prisma/seed-data';
import { PILOT_COURSES, PILOT_TEMPLATE } from '../pilot';

const items = LEGACY_SHORT_ITEMS.map(([skill, slug], sortOrder) => ({
  course: { slug },
  competency: { slug: skill },
  sortOrder,
  isRequired: true,
}));
const source = { slug: 'parcours-court', type: 'SHORT', items };
const destination = {
  slug: PILOT_TEMPLATE,
  type: 'SHORT',
  targetWeeks: 12,
  isActive: true,
  cohorts: [],
  items: [],
};
const pending = {
  ...items[0],
  status: 'COMPLETED',
  validationStatus: 'PENDING',
  proofType: 'LINK',
  proofUrl: 'https://example.test/proof',
  isLegacy: false,
};

function fixture() {
  const write = vi.fn().mockResolvedValue({ id: 'created' });
  const tx = {
    $queryRaw: vi.fn(),
    cohort: {
      findUnique: vi
        .fn()
        .mockResolvedValue({ id: 'pilot', pathwayType: 'SHORT', pathwayTemplate: source }),
      update: write,
      create: write,
    },
    pathwayTemplate: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: write,
      updateMany: write,
      upsert: write,
    },
    courseResource: { findMany: vi.fn().mockResolvedValue([]), upsert: write },
    competency: { count: vi.fn().mockResolvedValue(0), upsert: write },
    enrollment: { findMany: vi.fn().mockResolvedValue([{ id: 'enrollment' }]) },
    courseProgress: { findMany: vi.fn().mockResolvedValue([pending]), createMany: write },
    competencyCourse: { upsert: write },
    pathwayTemplateItem: { upsert: write },
    $executeRaw: write,
  };
  return { tx, client: tx as unknown as Prisma.TransactionClient, write };
}

const assigned = PILOT_COURSES.map((c, sortOrder) => ({
  course: { slug: c.slug },
  competency: { slug: c.competency },
  isRequired: c.isRequired,
  sortOrder,
  enrollmentId: 'enrollment',
  isLegacy: false,
}));
const installed = { ...destination, id: 'created', items: assigned };
const switched = {
  id: 'pilot',
  pathwayType: 'SHORT',
  pathwayTemplateId: installed.id,
  pathwayTemplate: installed,
};

describe('pilot synchronization', () => {
  it('counts reviewable proofs before and after archival without writing', async () => {
    const { client, tx, write } = fixture();
    for (const isLegacy of [false, true]) {
      tx.courseProgress.findMany.mockResolvedValue([{ ...pending, isLegacy }]);
      expect((await inspectPilot(client)).pendingHistory).toBe(1);
    }
    expect(write).not.toHaveBeenCalled();
  });

  it('creates a dedicated non-default template and never copies proof fields', async () => {
    const { tx, client, write } = fixture();
    tx.cohort.findUnique
      .mockResolvedValueOnce({ id: 'pilot', pathwayType: 'SHORT', pathwayTemplate: source })
      .mockResolvedValue(switched);
    tx.pathwayTemplate.findUnique.mockResolvedValueOnce(null).mockResolvedValue(installed);
    tx.courseProgress.findMany.mockResolvedValueOnce([pending]).mockResolvedValue(assigned);
    await syncPilot(client);
    expect(write.mock.calls[0]?.[0]).toMatchObject({
      data: { slug: PILOT_TEMPLATE, isDefault: false },
    });
    expect(write.mock.calls.some(([arg]) => arg?.where?.isDefault !== undefined)).toBe(false);
    const additions = write.mock.calls.at(-1)?.[0].data;
    expect(additions).toEqual(
      PILOT_COURSES.map(({ isRequired }, sortOrder) => ({
        enrollmentId: 'enrollment',
        competencyId: 'created',
        courseId: 'created',
        sortOrder,
        isRequired,
      })),
    );
  });

  it.each<[string, (tx: ReturnType<typeof fixture>['tx']) => void]>([
    [
      'pilot already marked default',
      (tx) => tx.pathwayTemplate.findUnique.mockResolvedValue({ ...destination, isDefault: true }),
    ],
    [
      'unarchived old courses after switch',
      (tx) => {
        tx.cohort.findUnique.mockResolvedValue(switched);
        tx.pathwayTemplate.findUnique.mockResolvedValue(installed);
      },
    ],
    [
      'missing assignments after switch',
      (tx) => {
        tx.cohort.findUnique.mockResolvedValue(switched);
        tx.pathwayTemplate.findUnique.mockResolvedValue(installed);
        tx.courseProgress.findMany.mockResolvedValue(assigned.slice(1));
      },
    ],
    ['missing cohort', (tx) => tx.cohort.findUnique.mockResolvedValue(null)],
    [
      'custom source',
      (tx) =>
        tx.cohort.findUnique.mockResolvedValue({
          pathwayType: 'SHORT',
          pathwayTemplate: { ...source, items: items.slice(1) },
        }),
    ],
    [
      'shared template',
      (tx) =>
        tx.pathwayTemplate.findUnique.mockResolvedValue({
          ...destination,
          cohorts: [{ id: 'other' }],
        }),
    ],
    [
      'custom template items',
      (tx) => tx.pathwayTemplate.findUnique.mockResolvedValue({ ...destination, items }),
    ],
    [
      'course slug collision',
      (tx) =>
        tx.courseResource.findMany.mockResolvedValue([
          {
            ...PILOT_COURSES[0],
            url: 'https://example.test/other',
            isActive: true,
            pathwayItems: [],
            progress: [],
          },
        ]),
    ],
    ['disabled skill', (tx) => tx.competency.count.mockResolvedValue(1)],
    [
      'incompatible progress',
      (tx) => tx.courseProgress.findMany.mockResolvedValue([{ ...pending, isRequired: false }]),
    ],
    [
      'unreviewable proof',
      (tx) => tx.courseProgress.findMany.mockResolvedValue([{ ...pending, proofUrl: null }]),
    ],
  ])('rejects %s before the first write', async (_, configure) => {
    const { client, tx, write } = fixture();
    configure(tx);
    await expect(syncPilot(client)).rejects.toBeInstanceOf(PilotConflict);
    expect(write).not.toHaveBeenCalled();
  });
});
