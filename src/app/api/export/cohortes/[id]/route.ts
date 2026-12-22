import { getCurrentUser } from '@/lib/auth/session';
import { cohortDashboard } from '@/lib/queries/cohort-dashboard';
import { PILOT_COHORT } from '@/lib/pilot';
import { formatDate } from '@/lib/utils/dates';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const cell = (v: string | number | null | undefined) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** The cohort dashboard as a CSV the volunteers open in Google Sheets. UTF-8 with BOM so Excel keeps the accents. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user || user.role === 'PARTICIPANT') return new Response('Unauthorized', { status: 401 });
  const { id } = await params;
  const data = await cohortDashboard(id);
  if (!data) return new Response('Not found', { status: 404 });

  const pilot = data.cohort.slug === PILOT_COHORT;
  const header = [
    'Prénom',
    'Nom',
    'E-mail',
    'Statut',
    'Mentor',
    ...(pilot ? ['Parcours mesuré'] : []),
    'Cours requis',
    'Terminés déclarés',
    'Preuves validées (cours requis)',
    'En cours',
    'Heures obligatoires',
    '% déclaré (pondéré)',
    'Déclaration partielle sans %',
    '% validé (pondéré)',
    'Début',
    'Fin',
    '% attendu (indicatif)',
    'Rythme des cours',
    ...(pilot ? ['Rencontres déclarées sur 3'] : []),
    'Preuves en attente',
    ...(pilot ? ['Preuves en attente (ancien parcours)'] : []),
    'Dernière déclaration',
    'Dernière activité',
    'Inactif',
  ];
  const lines = data.rows.map(({ enrollment: e, summary, inactive }) =>
    [
      e.user.firstName,
      e.user.lastName,
      e.user.email,
      e.status,
      e.mentor ? `${e.mentor.firstName} ${e.mentor.lastName}` : '',
      ...(pilot ? [summary.historicalResult ? 'Ancien parcours' : 'Parcours actuel'] : []),
      summary.required,
      summary.declared,
      summary.validated,
      summary.ongoing,
      summary.hours,
      summary.reportedPct,
      summary.unspecified ? 'oui' : 'non',
      summary.approvedPct,
      formatDate(data.cohort.startDate),
      formatDate(data.cohort.endDate),
      summary.expectedPct,
      summary.label,
      ...(pilot ? [summary.historicalResult ? null : e.pilotMeetings] : []),
      summary.pending,
      ...(pilot ? [summary.historicalPending] : []),
      e.activity[0] ? formatDate(e.activity[0].createdAt) : '',
      e.lastActivityAt ? formatDate(e.lastActivityAt) : '',
      inactive ? 'oui' : 'non',
    ]
      .map(cell)
      .join(';'),
  );
  const body = '﻿' + [header.map(cell).join(';'), ...lines].join('\r\n');
  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="cohorte-${data.cohort.slug}.csv"`,
    },
  });
}
