'use client';

import { useActionState, useState } from 'react';
import { enrollParticipants } from '@/actions/cohort';
import { app } from '@/i18n/app/fr';
import { fieldErrorFor, SubmitButton } from './fields';

export function EnrollParticipantsForm({ cohortId }: { cohortId: string }) {
  const t = app.cohorts.enroll;
  const [emails, setEmails] = useState('');
  const [editing, setEditing] = useState(false);
  const [state, submit, pending] = useActionState(
    async (
      previous: Awaited<ReturnType<typeof enrollParticipants>> | undefined,
      form: FormData,
    ) => {
      const result = await enrollParticipants(previous, form);
      if (result.ok) setEmails('');
      setEditing(false);
      return result;
    },
    undefined,
  );
  const errors = !editing && state && !state.ok ? state : undefined;
  const error = fieldErrorFor(errors?.fieldErrors, { ...app.errors, ...t.errors })('emails');
  const report = !editing && state?.ok ? state.data : undefined;
  const messages: Record<string, string> = t.errors;

  return (
    <details className="enroll">
      <summary className="btn btn-ink btn-sm">{t.title}</summary>
      <form action={submit} className="form panel">
        <input type="hidden" name="cohortId" value={cohortId} />
        <div className="field" data-invalid={error ? 'true' : undefined}>
          <label htmlFor="emails" className="field__label">
            {t.emails}
          </label>
          <p className="field__help" id="emails-help">
            {t.help}
          </p>
          <textarea
            id="emails"
            name="emails"
            rows={4}
            className="field__input"
            required
            spellCheck={false}
            autoCapitalize="none"
            aria-describedby={error ? 'emails-help emails-error' : 'emails-help'}
            aria-invalid={!!error}
            value={emails}
            onChange={(event) => {
              setEmails(event.target.value);
              setEditing(true);
            }}
            readOnly={pending}
          />
          {error ? (
            <p className="field__error" id="emails-error" role="alert">
              {error} {errors?.fieldErrors?.['emails.invalid']?.join(', ')}
            </p>
          ) : null}
        </div>
        <p className="muted">{t.instructions}</p>
        {errors && !error ? (
          <p role="alert" className="form__error">
            {messages[errors.formError ?? ''] ?? app.common.unknownError}
          </p>
        ) : null}
        {report ? (
          <div role="status">
            <p className="form__success">
              {t.result
                .replace('{added}', String(report.added))
                .replace('{existing}', String(report.existing))}
            </p>
            {report.excluded.length ? (
              <p className="form__error">
                {t.excluded} {report.excluded.join(', ')}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="form__actions">
          <SubmitButton label={t.submit} pending={t.pending} className="btn btn-ink btn-sm" />
        </div>
      </form>
    </details>
  );
}
