import { EnrollmentSwitcher } from '@/components/app/enrollment-switcher';
import type { Metadata } from 'next';
import {
  CourseHistory,
  TrackingBars,
  TrackingNote,
  MeetingCount,
} from '@/components/app/course-tracking';
import { MeetingForm } from '@/components/forms/meeting-form';
import { MicrosoftResources } from '@/components/app/microsoft-resources';
import { PILOT_COHORT, PILOT_MEETINGS, MICROSOFT_SLUG } from '@/lib/pilot';
import { StatusBadge } from '@/components/app/badge';
import { ProgressForm } from '@/components/forms/progress-form';
import { ExternalLink } from '@/components/icons';
import { app } from '@/i18n/app/fr';
import { requireRole } from '@/lib/auth/guards';
import { trackCourses } from '@/lib/progress';
import { formatDate } from '@/lib/utils/dates';
import { myEnrollment, participantEnrollments } from '@/lib/queries/participant';

export const metadata: Metadata = { title: app.myPath.title, robots: { index: false } };

export default async function MyPathPage({ searchParams }: { searchParams: Promise<{ inscription?: string }> }) {
  const user = await requireRole('PARTICIPANT');
  const selection = await participantEnrollments(user.id, (await searchParams).inscription);
  const t = app.myPath;
  const e = await myEnrollment(user.id, selection.id);
  if (!e) {
    return (
      <div className="page">
        <header className="page__head">
          <h1>{t.title}</h1>
        </header>
        <p className="empty">{t.noEnrollment}</p>
      </div>
    );
  }
  const summary = trackCourses(e, e.cohort);
  const rows = e.progress.filter((row) => !row.isLegacy);
  const editable = e.status === 'ACTIVE';
  const pilot = e.cohort.slug === PILOT_COHORT;

  return (
    <div className="page pathway">
      <header className="page__head">
        <div>
          <h1>{t.title}</h1>
          <p className="muted">
            {e.cohort.name} · Du {formatDate(e.cohort.startDate)} au {formatDate(e.cohort.endDate)}
            {e.mentor && ` · Mentor : ${e.mentor.firstName} ${e.mentor.lastName}`}
          </p>
        </div>
        <StatusBadge kind="enrollmentStatus" value={e.status} />
      </header>

      <EnrollmentSwitcher selection={selection} page="mon-parcours" />
      <section className="panel panel--sand pathway__summary" aria-label="Avancement des cours">
        <TrackingBars summary={summary} />
        <p className="list__sub">
          Vous déclarez votre avancement. Seule l’équipe valide vos preuves. Aucun suivi automatique
          sur les sites externes.
        </p>
        {!summary.historicalResult && <TrackingNote cohort={e.cohort} />}
      </section>

      {!summary.historicalResult && <section className="panel pathway__courses" aria-labelledby="my-courses">
        <div className="page__head">
          <h2 id="my-courses">Mes cours</h2>
          {pilot && <span className="list__sub">Pilote · 3 mois · Environ 7 h par semaine</span>}
        </div>
        {!rows.length && <p>Les cours de cette cohorte ne sont pas encore disponibles.</p>}
        {rows.map((row, index) => (
          <article
            className="course-row path-course"
            key={row.id}
            aria-labelledby={`course-${row.id}`}
          >
            <div className="path-course__head">
              <span className="path-course__index" aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <div className="list__main">
                <h3 id={`course-${row.id}`}>{row.course.title}</h3>
                <span className="list__sub">
                  {row.course.provider} · {app.participant.languageOf[row.course.language]} ·{' '}
                  <strong>{row.course.estimatedHours} h</strong>
                  {' · '}
                  <strong className={row.isRequired ? undefined : 'path-course__optional'}>
                    {row.isRequired ? 'Obligatoire' : 'Facultatif'}
                  </strong>
                </span>
              </div>
              <div className="path-course__status">
                <StatusBadge kind="progressStatus" value={row.status} />
                {row.progressPercent !== null && <strong>{row.progressPercent} %</strong>}
                {row.validationStatus !== 'NONE' && (
                  <StatusBadge kind="validationStatus" value={row.validationStatus} />
                )}
              </div>
              <a
                className="btn btn-outline btn-sm"
                href={row.course.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`${t.openCourse} · ${row.course.title} (nouvel onglet)`}
              >
                {t.openCourse} <ExternalLink size={14} />
              </a>
            </div>
            <div className="path-course__body">
              {row.course.description && <p className="list__sub">{row.course.description}</p>}
              {row.course.slug === MICROSOFT_SLUG && <MicrosoftResources />}
              {row.validationStatus === 'REJECTED' && (
                <p className="form__error">
                  {t.rejected}
                  {row.validationNote}
                </p>
              )}
              {row.validationStatus === 'VALIDATED' ? (
                <p className="list__sub">{t.locked}</p>
              ) : (
                editable && (
                  <details className="path-course__edit">
                    <summary>Mettre à jour ma progression</summary>
                    <ProgressForm
                      id={row.id}
                      status={row.status}
                      progressPercent={row.progressPercent}
                      proofUrl={row.proofUrl}
                    />
                  </details>
                )
              )}
            </div>
          </article>
        ))}
        {editable && (
          <p className="list__sub">
            Pour terminer un cours, joignez le lien d’un certificat ou d’une capture d’écran. Aucun
            certificat payant n’est exigé.
          </p>
        )}
      </section>}

      {pilot && !summary.historicalResult && (
        <section className="panel">
          <h2>Rencontre mensuelle avec une personnalité</h2>
          <p className="muted">
            Activité obligatoire · Environ 1 h par mois, durée à confirmer. L’équipe communiquera
            les modalités.
          </p>
          {editable ? (
            <MeetingForm enrollmentId={e.id} count={e.pilotMeetings} total={PILOT_MEETINGS} />
          ) : (
            <MeetingCount count={e.pilotMeetings} />
          )}
        </section>
      )}
      <CourseHistory rows={e.progress} />
    </div>
  );
}
