/** The pilot brief sets the workload. It can differ from the provider's full course. */
export const PILOT_COHORT = 'pilote-2026';
export const PILOT_TEMPLATE = 'parcours-court-pilote';
export const PILOT_MEETINGS = 3;
export const MICROSOFT_SLUG = 'pilote-microsoft-numerique-fr';

export const PILOT_COURSES = [
  {
    slug: 'pilote-unlock-your-english',
    title: 'Unlock Your English',
    provider: 'FUN MOOC',
    url: 'https://www.fun-mooc.fr/fr/cours/unlock-your-english/',
    language: 'en',
    estimatedHours: 15,
    isRequired: true,
    competency: 'communication-professionnelle',
    hasCertificate: true,
    certificateIsFree: true,
    description: 'Anglais de base. Cours en anglais, fiche de présentation en français.',
  },
  {
    slug: MICROSOFT_SLUG,
    title: 'Digital Literacy',
    provider: 'Microsoft',
    url: 'https://www.microsoft.com/en-us/digital-literacy',
    language: 'fr',
    estimatedHours: 20,
    isRequired: true,
    competency: 'culture-numerique',
    hasCertificate: false,
    certificateIsFree: false,
    description: 'Six modules en français. Les 20 h couvrent l’ensemble des modules.',
  },
  {
    slug: 'pilote-developper-sa-pensee-critique',
    title: 'Développer sa pensée critique',
    provider: 'FUN MOOC · ULB',
    url: 'https://www.fun-mooc.fr/fr/cours/developper-sa-pensee-critique/',
    language: 'fr',
    estimatedHours: 21,
    isRequired: true,
    competency: 'pensee-critique',
    hasCertificate: true,
    certificateIsFree: true,
    description: 'Six semaines à environ 3 h 30 par semaine. Quiz et évaluation finale.',
  },
  {
    slug: 'pilote-novasavo-resolution',
    title: 'Résolution de problèmes',
    provider: 'Novasavo',
    url: 'https://novasavo.com/course/resolution-de-problemes/',
    language: 'fr',
    estimatedHours: 20,
    isRequired: true,
    competency: 'resolution-de-problemes',
    hasCertificate: true,
    certificateIsFree: false,
    description:
      'Le pilote prévoit 20 h pour ce volet. La fiche pédagogique estime le cours en ligne seul à 3 à 6 h.',
  },
  {
    slug: 'pilote-louvainx-penser-critique',
    title: 'Penser critique',
    provider: 'LouvainX · edX',
    url: 'https://www.edx.org/learn/critical-thinking-skills/universite-catholique-de-louvain-penser-critique',
    language: 'fr',
    estimatedHours: 23,
    isRequired: false,
    competency: 'raisonnement-logique',
    hasCertificate: true,
    certificateIsFree: false,
    description:
      'Logique et pensée critique. Les 23 h correspondent à une sélection du cours, dont une séance sur le leadership.',
  },
] as const;

const microsoft =
  'https://cdn-dynmedia-1.microsoft.com/is/content/microsoftcorp/microsoft/msc/documents/presentations/';
export const MICROSOFT_RESOURCES = [
  ['Travailler sur ordinateur', 'fr_01_Work-with-computers.zip'],
  ['Consulter des informations en ligne', 'fr_02_Access-information-online.zip'],
  ['Communiquer en ligne', 'fr_03_Communicate-online.zip'],
  [
    'Travailler en ligne de manière sûre et responsable',
    'fr_04_Participate-safely-and-responsibly-online.zip',
  ],
  ['Créer des contenus numériques', 'fr_05_Create-digital-content.zip'],
  [
    'Collaborer sur des contenus numériques et les gérer',
    'fr_06_Collaborate-and-manage-content-digitally.zip',
  ],
  ['Transcriptions des six modules', 'fr_transcript-files.zip'],
].map(([title, file]) => ({ title, url: microsoft + file }));
