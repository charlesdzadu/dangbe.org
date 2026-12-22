'use client';

import { useActionState, useState } from 'react';
import { reportMeetings } from '@/actions/progress';
import { SubmitButton } from './fields';

export function MeetingForm({
  enrollmentId,
  count,
  total,
}: {
  enrollmentId: string;
  count: number | null;
  total: number;
}) {
  const [result, action, pending] = useActionState(reportMeetings, undefined);
  const [value, setValue] = useState(count?.toString() ?? '');
  return (
    <form className="form" action={action}>
      <input name="enrollmentId" type="hidden" value={enrollmentId} />
      <div className="form__inline">
        <div className="field">
          <label className="field__label" htmlFor="attended">
            Nombre de rencontres auxquelles j’ai participé
          </label>
          <select
            id="attended"
            className="field__input field__select"
            name="attended"
            required
            value={value}
            onChange={(event) => setValue(event.target.value)}
          >
            <option value="" disabled>
              Choisir
            </option>
            {Array.from({ length: total + 1 }, (_, n) => (
              <option key={n} value={n}>
                {n} sur {total}
              </option>
            ))}
          </select>
        </div>
        <SubmitButton
          label="Enregistrer ma participation"
          className="btn btn-ink btn-sm"
          arrow={false}
        />
      </div>
      {!pending && result?.ok && value === String(count) ? (
        <p role="status" className="form__success">
          Participation enregistrée.
        </p>
      ) : null}
      {result && !result.ok ? (
        <p role="alert" className="form__error">
          Enregistrement impossible. Vérifiez votre inscription et réessayez.
        </p>
      ) : null}
    </form>
  );
}
