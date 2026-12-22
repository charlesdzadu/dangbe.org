import { isProofUrl } from '../src/lib/proof-url';
import { Prisma } from '@prisma/client';
import { PILOT_COHORT, PILOT_COURSES, PILOT_TEMPLATE } from '../src/lib/pilot';
import { COMPETENCIES, LEGACY_SHORT_ITEMS } from './seed-data';

export class PilotConflict extends Error {}

const legacy = LEGACY_SHORT_ITEMS.map(([competency, slug]) => ({
  competency,
  slug,
  isRequired: true,
}));
const curriculum = PILOT_COURSES.map(({ competency, isRequired, ...course }, sortOrder) => {
  const skill = COMPETENCIES.find((c) => c.slug === competency);
  if (!skill) throw new PilotConflict('Compétence inconnue dans le programme.');
  return { course, skill, sortOrder, isRequired };
});

const itemSelect = {
  course: { select: { slug: true } },
  competency: { select: { slug: true } },
  isRequired: true,
  sortOrder: true,
} as const;

type Item = Prisma.PathwayTemplateItemGetPayload<{ select: typeof itemSelect }>;

function matchesItem(item: Item, historical: boolean) {
  const slug = item.course.slug;
  const list = historical ? legacy : PILOT_COURSES;
  const index = list.findIndex((c) => c.slug === slug);
  const expected = list[index];
  return (
    expected &&
    expected.competency === item.competency.slug &&
    expected.isRequired === item.isRequired &&
    item.sortOrder === index
  );
}

/** All compatibility checks are reads. The writer uses the same transaction and snapshot. */
export async function inspectPilot(tx: Prisma.TransactionClient, createIfMissing = false) {
  const existing = await tx.cohort.findUnique({
    where: { slug: PILOT_COHORT },
    include: { pathwayTemplate: { include: { items: { select: itemSelect } } } },
  });
  if (!existing && !createIfMissing) throw new PilotConflict('Cohorte pilote introuvable.');
  if (existing) {
    const source = existing.pathwayTemplate;
    if (
      existing.pathwayType !== 'SHORT' ||
      source.type !== 'SHORT' ||
      !['parcours-court', PILOT_TEMPLATE].includes(source.slug)
    ) {
      throw new PilotConflict('Type ou modèle de la cohorte incompatible.');
    }
    if (
      source.slug === 'parcours-court' &&
      (source.items.length !== legacy.length ||
        source.items.some((item) => !matchesItem(item, true)))
    ) {
      throw new PilotConflict('Le parcours court d’origine a été personnalisé.');
    }
  }

  const destination = await tx.pathwayTemplate.findUnique({
    where: { slug: PILOT_TEMPLATE },
    include: {
      items: { select: itemSelect },
      cohorts: { where: { slug: { not: PILOT_COHORT } }, select: { id: true }, take: 1 },
    },
  });
  if (
    destination &&
    (destination.isDefault ||
      destination.type !== 'SHORT' ||
      !destination.isActive ||
      destination.targetWeeks !== 12 ||
      destination.cohorts.length ||
      destination.items.some((item) => !matchesItem(item, false)))
  ) {
    throw new PilotConflict('Le modèle pilote est incompatible, personnalisé ou partagé.');
  }

  const resources = await tx.courseResource.findMany({
    where: { slug: { in: curriculum.map((c) => c.course.slug) } },
    include: {
      pathwayItems: {
        where: { template: { slug: { not: PILOT_TEMPLATE } } },
        select: { id: true },
        take: 1,
      },
      progress: {
        where: { enrollment: { cohort: { slug: { not: PILOT_COHORT } } } },
        select: { id: true },
        take: 1,
      },
    },
  });
  for (const resource of resources) {
    const expected = curriculum.find((c) => c.course.slug === resource.slug)?.course;
    if (
      !expected ||
      !resource.isActive ||
      resource.pathwayItems.length ||
      resource.progress.length ||
      Object.entries(expected).some(
        ([field, value]) => resource[field as keyof typeof expected] !== value,
      )
    ) {
      throw new PilotConflict('Une ressource du pilote est incompatible ou partagée.');
    }
  }
  if (
    await tx.competency.count({
      where: { slug: { in: curriculum.map((c) => c.skill.slug) }, isActive: false },
    })
  )
    throw new PilotConflict('Une compétence du pilote est désactivée.');

  const enrollments = await tx.enrollment.findMany({
    where: { cohort: { slug: PILOT_COHORT } },
    select: { id: true, status: true, pilotMeetings: true },
  });
  const rows = await tx.courseProgress.findMany({
    where: { enrollment: { cohort: { slug: PILOT_COHORT } } },
    select: {
      ...itemSelect,
      enrollmentId: true,
      isLegacy: true,
      status: true,
      progressPercent: true,
      validationStatus: true,
      proofType: true,
      proofUrl: true,
    },
  });
  const switched = existing?.pathwayTemplate.slug === PILOT_TEMPLATE;
  if (switched && destination?.items.length !== curriculum.length) {
    throw new PilotConflict('Le modèle affecté au pilote est incomplet.');
  }
  const assignments = new Map<string, Set<string>>();
  let pendingHistory = 0;
  for (const row of rows) {
    const historical = legacy.some((c) => c.slug === row.course.slug);
    if (!matchesItem(row, historical) || (row.isLegacy && !historical)) {
      throw new PilotConflict('Une progression ne correspond à aucun cours attendu.');
    }
    if (switched && historical !== row.isLegacy) {
      throw new PilotConflict('Un ancien cours est encore actif après la bascule.');
    }
    if (!historical) {
      const assigned = assignments.get(row.enrollmentId) ?? new Set<string>();
      assigned.add(row.course.slug);
      assignments.set(row.enrollmentId, assigned);
    }
    if (row.validationStatus === 'PENDING') {
      if (row.status !== 'COMPLETED' || row.proofType !== 'LINK' || !isProofUrl(row.proofUrl)) {
        throw new PilotConflict('Une preuve en attente ne peut pas être examinée.');
      }
      if (historical) pendingHistory++;
    }
  }
  if (switched) {
    for (const enrollment of enrollments) {
      const assigned = assignments.get(enrollment.id);
      if (enrollment.status === 'COMPLETED' && !assigned) continue;
      if (!assigned || curriculum.some(({ course }) => !assigned.has(course.slug))) {
        throw new PilotConflict('Affectations incomplètes après la bascule du pilote.');
      }
    }
  }
  return { existing, destination, enrollments, pendingHistory };
}

/** Only add missing assignments. A historical submission always keeps its original course. */
export async function syncPilot(tx: Prisma.TransactionClient, createIfMissing = false) {
  // Pair with the shared lock in both admission paths. READ COMMITTED makes
  // enrollments committed while we waited visible to the following checks.
  await tx.$queryRaw`SELECT id FROM cohorts WHERE slug = ${PILOT_COHORT} FOR UPDATE`;
  await tx.$queryRaw`SELECT e.id FROM enrollments e JOIN cohorts c ON c.id=e.cohort_id
    WHERE c.slug = ${PILOT_COHORT} ORDER BY e.id FOR NO KEY UPDATE OF e`;
  const { existing, destination, enrollments, pendingHistory } = await inspectPilot(
    tx,
    createIfMissing,
  );
  const template =
    destination ??
    (await tx.pathwayTemplate.create({
      data: {
        slug: PILOT_TEMPLATE,
        name: 'Pilote · Parcours court de 3 mois',
        type: 'SHORT',
        targetWeeks: 12,
        descriptionFr:
          '76 h de cours obligatoires, une rencontre mensuelle obligatoire et 23 h facultatives. Environ 7 h par semaine.',
        isDefault: false,
      },
    }));
  const items: Pick<
    Prisma.CourseProgressCreateManyInput,
    'courseId' | 'competencyId' | 'sortOrder' | 'isRequired'
  >[] = [];
  for (const { course, skill, sortOrder, isRequired } of curriculum) {
    const competency = await tx.competency.upsert({
      where: { slug: skill.slug },
      update: {},
      create: { ...skill, sortOrder: COMPETENCIES.indexOf(skill) },
    });
    const resource = await tx.courseResource.upsert({
      where: { slug: course.slug },
      create: course,
      update: {},
    });
    const pair = { competencyId: competency.id, courseId: resource.id };
    await tx.competencyCourse.upsert({
      where: { competencyId_courseId: pair },
      create: pair,
      update: {},
    });
    const item = { ...pair, sortOrder, isRequired };
    await tx.pathwayTemplateItem.upsert({
      where: { templateId_courseId: { templateId: template.id, courseId: resource.id } },
      create: { templateId: template.id, ...item },
      update: {},
    });
    items.push(item);
  }

  let cohort = existing && { id: existing.id, slug: existing.slug, name: existing.name };
  if (!cohort) {
    // Only the initial seed opts into creating the pilot.
    cohort = await tx.cohort.create({
      data: {
        slug: PILOT_COHORT,
        name: 'Cohorte pilote 2026',
        pathwayType: 'SHORT',
        pathwayTemplateId: template.id,
        startDate: new Date('2026-11-02T00:00:00Z'),
        endDate: new Date('2027-01-31T00:00:00Z'),
        status: 'PLANNED',
        description: 'La première promotion : suivi rapproché, retours attendus sur chaque cours.',
      },
    });
  } else if (existing?.pathwayTemplateId !== template.id) {
    await tx.cohort.update({ where: { id: cohort.id }, data: { pathwayTemplateId: template.id } });
  }
  // Preserve the declaration timestamp, proof, review and all original IDs.
  const archived = await tx.$executeRaw`
    UPDATE course_progress p SET is_legacy = true
    FROM enrollments e, course_resources c
    WHERE p.enrollment_id = e.id AND e.cohort_id = ${cohort.id}
      AND p.course_id = c.id AND c.slug IN (${Prisma.join(legacy.map((c) => c.slug))})
      AND NOT p.is_legacy`;
  const added = await tx.courseProgress.createMany({
    data: enrollments
      .filter((e) => e.status !== 'COMPLETED')
      .flatMap(({ id }) => items.map((item) => ({ enrollmentId: id, ...item }))),
    skipDuplicates: true,
  });
  // Re-read all assignments, including any missing or misclassified rows.
  const verified = await inspectPilot(tx);
  if (verified.existing?.pathwayTemplateId !== template.id) {
    throw new PilotConflict('La cohorte ne pointe pas sur le modèle attendu.');
  }
  return { cohort, template, archived, added: added.count, pendingHistory };
}
