import { MICROSOFT_RESOURCES } from '@/lib/pilot';
import { ExternalLink } from '../icons';

export function MicrosoftResources() {
  return (
    <details className="pilot-files">
      <summary>Six modules en français et transcriptions (ZIP)</summary>
      <ol lang="fr">
        {MICROSOFT_RESOURCES.map(({ title, url }, index) => (
          <li key={url}>
            <a className="link-ink" href={url} rel="noopener noreferrer" target="_blank">
              {index < 6 ? `${index + 1}. ` : ''}
              {title} <ExternalLink size={12} />
            </a>
          </li>
        ))}
      </ol>
    </details>
  );
}
