import { proofVersion } from '@/lib/proof-version';
import type { CSSProperties } from 'react';
import { ProofDecision } from '@/components/forms/proof-decision';
import { app } from '@/i18n/app/fr';
import type { CourseTracking } from '@/lib/progress';
import type { ProgressRowFull } from '@/lib/queries/participant';
import { PILOT_COHORT, PILOT_MEETINGS } from '@/lib/pilot';
import { formatDate } from '@/lib/utils/dates';

export function TrackingNote({
  cohort,
}: {
  cohort: { slug: string; startDate: Date; endDate: Date };
}) {
  return (
    <details className="tracking-note">
      <summary>Comment lire le suivi ?</summary>
      <p>
        Le repère indique la part du temps écoulé du {formatDate(cohort.startDate)} au{' '}
        {formatDate(cohort.endDate)} inclus. Le rythme compare ce repère à l’avancement déclaré,
        pondéré par la durée des cours obligatoires. La part validée correspond aux cours dont
        l’équipe a accepté les preuves.
      </p>
      {cohort.slug === PILOT_COHORT && (
        <p>
          Les 84 h annoncées sont une estimation. Le détail prévoit 76 h de cours obligatoires et
          trois rencontres d’environ une heure, soit près de 79 h. Les rencontres et les 23 h
          facultatives sont suivies séparément.
        </p>
      )}
    </details>
  );
}

export function TrackingBars({ summary: s }: { summary: CourseTracking }) {
  const alert = s.pace === 'overdue' || s.pace === 'behind' || s.pace === 'late';
  return (
    <div className="tracking">
      <div className="tracking__line">
        <strong>{s.historicalResult && 'Bilan de l’ancien parcours · '}Cours obligatoires · {s.hours} h</strong>
        <span className={`badge ${alert ? 'badge--warn' : 'badge--muted'}`}>{s.label}</span>
      </div>
      <div className="tracking__line">
        <span>
          Déclaré · {s.unspecified ? 'au moins ' : ''}
          {s.reportedPct} %
        </span>
        <span>Preuves validées · {s.approvedPct} %</span>
      </div>
      <div className="bar tracking__bar" aria-hidden="true">
        <span
          className="tracking__declared"
          style={{ '--pct': `${s.reportedPct}%` } as CSSProperties}
        />
        <span style={{ '--pct': `${s.approvedPct}%` } as CSSProperties} />
        {s.expectedPct !== null ? <i style={{ left: `${s.expectedPct}%` }} /> : null}
      </div>
      <div className="tracking__line list__sub">
        <span>
          {s.ongoing} en cours · {s.declared}/{s.required} terminés · {s.validated}/{s.required}{' '}
          validés
        </span>
        {s.expectedPct !== null ? <span>Repère du jour · {s.expectedPct} %</span> : null}
      </div>
      {s.unspecified ? (
        <span className="list__sub">
          Le calcul exclut les progrès dont le pourcentage reste à préciser.
        </span>
      ) : null}
    </div>
  );
}

export function MeetingCount({ count }: { count: number | null }) {
  return (
    <span>
      Rencontres obligatoires déclarées ·{' '}
      {count === null ? 'non renseigné' : `${count}/${PILOT_MEETINGS}`}
    </span>
  );
}

export function CourseHistory({ rows, canReview = false }: { rows: ProgressRowFull[]; canReview?: boolean }) {
  const previous = rows.filter((row) => row.isLegacy);
  if (!previous.length) return null;
  const pending = previous.filter((row) => row.validationStatus === 'PENDING').length;
  return (
    <details className="panel history">
      <summary>
        Historique de l’ancien parcours ({previous.length}){' '}
        {pending > 0 && <span className="badge badge--warn">{pending} à examiner</span>}
      </summary>
      <p className="muted">
        Les déclarations sont archivées. L’équipe peut encore examiner les preuves en attente.
        Chaque décision reste rattachée au cours d’origine.
      </p>
      {previous.map((row) => (
        <div key={row.id} className="list__main">
          <span className="list__title">{row.course.title}</span>
          <span className="list__sub">
            {app.labels.progressStatus[row.status]}{' '}
            {row.progressPercent !== null ? `· ${row.progressPercent} %` : ''}
            {row.validationStatus !== 'NONE'
              ? ` · ${app.labels.validationStatus[row.validationStatus]}`
              : ''}
            {row.proofUrl && (
              <>
                {' '}
                ·{' '}
                <a
                  className="link-ink"
                  href={row.proofUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Voir la preuve
                </a>
              </>
            )}
            {row.validationNote && ` · ${row.validationNote}`}
          </span>
          {canReview && row.validationStatus === 'PENDING' && <ProofDecision id={row.id} version={proofVersion(row)} />}
        </div>
      ))}
    </details>
  );
}
