import Link from 'next/link';
import type { participantEnrollments } from '@/lib/queries/participant';
import { app } from '@/i18n/app/fr';

type Selection = Awaited<ReturnType<typeof participantEnrollments>>;

export function EnrollmentSwitcher({
  selection,
  page,
}: {
  selection: Selection;
  page: 'mon-parcours' | 'mes-evaluations';
}) {
  if (selection.options.length < 2) return null;
  const other = page === 'mon-parcours' ? 'mes-evaluations' : 'mon-parcours';
  return (
    <nav className="toolbar" aria-label="Choisir ma cohorte">
      {selection.options.map(({ id, cohort, status }) => (
        <Link
          key={id}
          className="chip"
          data-active={id === selection.id}
          aria-current={id === selection.id ? 'page' : undefined}
          href={`/espace/${page}?inscription=${id}`}
        >
          {cohort.name} · {app.labels.enrollmentStatus[status]}
        </Link>
      ))}
      <Link className="link-ink" href={`/espace/${other}?inscription=${selection.id}`}>
        {other === 'mes-evaluations' ? 'Évaluations de cette cohorte' : 'Parcours de cette cohorte'}
      </Link>
    </nav>
  );
}
