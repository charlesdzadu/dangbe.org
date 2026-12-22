import { Prisma } from '@prisma/client';
import { PILOT_COHORT, PILOT_COURSES, PILOT_TEMPLATE } from '../src/lib/pilot';
import { COMPETENCIES, LEGACY_SHORT_ITEMS } from './seed-data';

/** Run in one transaction. Never reuse a shared course or translate one course's proof into another. */
export async function syncPilot(tx: Prisma.TransactionClient, createIfMissing = false) {
  const existing = await tx.cohort.findUnique({
    where: { slug: PILOT_COHORT },
    include: { pathwayTemplate: true },
  });
  if (!existing && !createIfMissing) throw new Error('Cohorte pilote introuvable.');
  if (
    existing &&
    (existing.pathwayType !== 'SHORT' ||
      !['parcours-court', PILOT_TEMPLATE].includes(existing.pathwayTemplate.slug))
  ) {
    throw new Error('Le pilote utilise un modèle personnalisé. Aucune modification.');
  }

  const data = {
    name: 'Pilote · Parcours court de 3 mois',
    type: 'SHORT' as const,
    targetWeeks: 12,
    descriptionFr:
      '76 h de cours obligatoires, une rencontre mensuelle obligatoire et 23 h facultatives. Environ 7 h par semaine.',
    isDefault: true,
  };
  // Keep the original short template, its items, and the medium and long templates intact.
  await tx.pathwayTemplate.updateMany({
    where: { slug: 'parcours-court', type: 'SHORT', isDefault: true },
    data: { isDefault: false },
  });
  const template = await tx.pathwayTemplate.upsert({
    where: { slug: PILOT_TEMPLATE },
    create: { slug: PILOT_TEMPLATE, ...data },
    update: data,
  });
  const items: Pick<
    Prisma.CourseProgressCreateManyInput,
    'courseId' | 'competencyId' | 'sortOrder' | 'isRequired'
  >[] = [];
  for (const [sortOrder, course] of PILOT_COURSES.entries()) {
    const {
      competency,
      isRequired,
      slug,
      title,
      provider,
      url,
      language,
      estimatedHours,
      description,
      hasCertificate,
      certificateIsFree,
    } = course;
    const seed = COMPETENCIES.find((c) => c.slug === competency);
    if (!seed) throw new Error('Compétence inconnue');
    const skill = await tx.competency.upsert({
      where: { slug: competency },
      update: {},
      create: { ...seed, sortOrder: COMPETENCIES.indexOf(seed) },
    });
    const fields = {
      title,
      provider,
      url,
      language,
      estimatedHours,
      description,
      hasCertificate,
      certificateIsFree,
    };
    const resource = await tx.courseResource.upsert({
      where: { slug },
      create: { slug, ...fields },
      update: fields,
    });
    const pair = { competencyId: skill.id, courseId: resource.id };
    await tx.competencyCourse.upsert({
      where: { competencyId_courseId: pair },
      create: pair,
      update: {},
    });
    const item = { ...pair, sortOrder, isRequired };
    await tx.pathwayTemplateItem.upsert({
      where: { templateId_courseId: { templateId: template.id, courseId: resource.id } },
      create: { templateId: template.id, ...item },
      update: item,
    });
    items.push(item);
  }
  if (
    (await tx.pathwayTemplateItem.count({ where: { templateId: template.id } })) !== items.length
  ) {
    throw new Error('Le modèle pilote comporte des ajouts personnalisés. Aucune modification.');
  }

  const cohort = existing
    ? await tx.cohort.update({
        where: { id: existing.id },
        data: { pathwayTemplateId: template.id },
      })
    : await tx.cohort.create({
        data: {
          slug: PILOT_COHORT,
          name: 'Cohorte pilote 2026',
          pathwayType: 'SHORT',
          pathwayTemplateId: template.id,
          startDate: new Date('2026-11-02T00:00:00Z'),
          endDate: new Date('2027-01-31T00:00:00Z'),
          status: 'PLANNED',
          description:
            'La première promotion : suivi rapproché, retours attendus sur chaque cours.',
        },
      });
  const enrollments = await tx.enrollment.findMany({
    where: { cohortId: cohort.id },
    select: { id: true },
  });
  // Only the seven superseded resources. Avoid changing updated_at, an existing proof or its dates.
  const archived = await tx.$executeRaw`
    UPDATE course_progress p SET is_legacy = true
    FROM enrollments e, course_resources c
    WHERE p.enrollment_id = e.id AND e.cohort_id = ${cohort.id}
      AND p.course_id = c.id AND c.slug IN (${Prisma.join(LEGACY_SHORT_ITEMS.map(([, slug]) => slug))})
      AND NOT p.is_legacy`;
  const added = await tx.courseProgress.createMany({
    data: enrollments.flatMap(({ id }) => items.map((item) => ({ enrollmentId: id, ...item }))),
    skipDuplicates: true,
  });
  return { cohort, template, archived, added: added.count };
}
