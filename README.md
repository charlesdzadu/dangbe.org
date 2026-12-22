# dangbe.org

Le site de DANGBE : une vitrine bilingue (FR / EN) et l'espace de suivi des cohortes. Un seul projet Next.js.

DANGBE est une initiative indépendante et bénévole au Togo qui prépare les jeunes diplômés aux compétences qu'attendent les entreprises et les ONG, par un programme gratuit bâti sur des cours en ligne ouverts. Les cours ne sont pas hébergés ici : les participants déclarent leur progression et joignent une preuve ; l'équipe fait le screening des candidatures, valide les preuves et mène les évaluations.

## Stack

- Next.js 15 (App Router), React 19, TypeScript strict, CSS maison (pas de Tailwind).
- Prisma 6 + Postgres (Neon en production, Docker en local).
- Sessions maison (cookie httpOnly + table `sessions`), bcryptjs, zod.
- E-mails transactionnels via Resend (sans clé : impression en console).
- Hébergement prévu : Vercel (région `fra1`) + Neon (`aws-eu-central-1`). Un `Dockerfile` existe comme porte de sortie.

## Démarrer en local

```bash
cp .env.example .env          # puis adaptez si besoin
pnpm install
pnpm db:up                    # Postgres 16 dans Docker, port 5433
pnpm db:migrate               # applique les migrations
pnpm db:seed                  # compétences, cours, modèles, cohorte pilote (+ démo si SEED_DEMO=1)
pnpm db:seed:admin            # crée admin@dangbe.org (ADMIN_PASSWORD ou mot de passe généré affiché une fois)
pnpm dev                      # http://localhost:3000
```

Comptes de démo (avec `SEED_DEMO=1`) : `mentor@dangbe.test` / `dangbe-mentor-2026`, `participant@dangbe.test` / `dangbe-participant-2026`.

Vérifications : `pnpm typecheck`, `pnpm lint`, `pnpm test`, `NEXT_BUILD_DIR=.next-check pnpm build` (construit à côté du serveur de dev sans le perturber).

## Structure

```
src/app/(site)/        pages publiques FR à la racine, miroir EN sous /en
src/app/(auth)/        connexion, mot de passe oublié, réinitialisation, invitation
src/app/espace/        espace connecté : (team) candidatures, cohortes, participants, validations ;
                       (admin) parcours, utilisateurs ; (participant) mon-parcours, mes-evaluations
src/actions/           server actions (une par domaine) : guard → zod → transaction → revalidate → e-mail
src/lib/auth/          sessions, tokens, mots de passe, guards
src/lib/validation/    schémas zod partagés formulaires ↔ actions
src/i18n/              dictionnaires FR (référence) et EN ; src/i18n/app/fr.ts pour l'espace
src/app/globals.css    tokens et primitives ; src/app/styles/blocks.css le langage de page
prisma/                schéma, migrations, seeds
```

## Rôles

- `ADMIN` : tout, dont les décisions d'admission, les cohortes, le catalogue et les utilisateurs.
- `MENTOR` : notation des candidatures, suivi des participants, validation des preuves, évaluations, notes.
- `PARTICIPANT` : son parcours (progression + preuves) et ses évaluations.

Un mentor voit tous les participants ; le champ « mentor » sert au filtre « mes participants ».

## Pilote de trois mois

Après connexion, **Mon parcours** ouvre le tableau de bord privé du participant. Il donne accès aux cinq cours externes, aux six modules Microsoft et aux transcriptions. Les quatre cours obligatoires représentent 76 h. La rencontre mensuelle obligatoire (environ 1 h à confirmer) et les 23 h facultatives se suivent séparément. Le volume indicatif annoncé de 84 h ne coïncide pas avec les quelque 79 h détaillées. Pour Novasavo, le pilote réserve 20 h au volet dont la ressource seule est estimée à 3–6 h.

Le repère compare le temps écoulé entre les dates de la cohorte (fin de journée incluse, heure de Lomé) aux heures déclarées. Une progression sans pourcentage laisse un minimum connu. Le tableau de cohorte et son CSV distinguent la dernière déclaration de la dernière activité, qui inclut les connexions. L’équipe vérifie les preuves manuellement. Il n’y a ni synchronisation externe ni échéance par cours.

Sur une base existante, après migration du schéma et génération du client Prisma, `pnpm db:pilot --check` vérifie la compatibilité du pilote dans une transaction en lecture seule. La commande indique le nombre d’inscriptions et de preuves historiques en attente. Elle ne vérifie pas l’identité de la base. Confirmer séparément la cible de production et le point de restauration.

Une fois la nouvelle application en service, `pnpm db:pilot` répète ces contrôles avant toute écriture dans la même transaction que la synchronisation. Si la cohorte est absente, le modèle incompatible, une ressource du pilote partagée ou une preuve en attente inexploitable, la commande s’arrête. Examiner la cause avant de réessayer. Le modèle dédié est affecté à `pilote-2026` sans toucher aux modèles par défaut. Les cours manquants sont ajoutés sans reprise automatique des preuves. Les inscriptions, les dates et les progressions sont conservées. La commande ne crée aucun compte et n’envoie aucun message. Sur une base neuve, `pnpm db:seed` inclut cette synchronisation.

Les sept anciens cours restent en lecture seule pour les participants. Dans **Validations** ou dans l’historique de la fiche participant, les mentors et administrateurs peuvent encore examiner une preuve en attente et consigner une décision sur son cours d’origine. La décision manuelle déclenche la notification habituelle. Le tableau de cohorte et son export distinguent ces preuves du suivi du parcours actuel.

### Règles de bascule et contrôles

La synchronisation et les deux modes d’inscription verrouillent la même cohorte avant la lecture des cours. Le contrôle final vérifie chaque affectation avant validation de la transaction. Un ancien cours non archivé après bascule, un modèle pilote devenu modèle par défaut ou une affectation incomplète font échouer le contrôle. Le pilote doit être dédié et ne doit pas devenir le modèle court par défaut.

Une inscription déjà marquée **Terminée** conserve son bilan sur les anciens cours et ne reçoit pas de nouvelles obligations. Son rythme est clôturé. Une réactivation explicite lui attribue les cinq cours du pilote en conservant les preuves historiques. Si le modèle est incompatible, le changement de statut est annulé. Pour une inscription toujours active, les anciennes preuves restent consultables et examinables séparément. Les cinq nouveaux cours démarrent sans transfert de crédit. Le statut administratif de l’inscription détermine cette distinction, indépendamment du nombre de déclarations. Les écrans **Mon parcours** et **Mes évaluations** proposent un sélecteur quand plusieurs inscriptions sont accessibles. La plus récente des inscriptions actives est proposée en priorité.

Les décisions sont liées à la version de la preuve affichée. Après remplacement ou archivage, actualiser la page et examiner la preuve à nouveau. La première connexion d’un participant exige une inscription active au moment de l’activation. Les invitations de l’équipe ne dépendent pas des inscriptions.

### Tests de concurrence

Les tests unitaires se lancent avec `pnpm test`. Les tests PostgreSQL nécessitent une base locale jetable vide dont le nom commence par `dangbe_test_`, accessible sur `127.0.0.1`. Configurer `DATABASE_URL` et `DIRECT_URL` pour cette même base, sans clé Resend. Appliquer les migrations sans seed puis exécuter `DANGBE_PG_TEST=1 pnpm test`. Les tests utilisent des comptes fictifs, un transport simulé et de vraies transactions concurrentes. Utiliser une nouvelle base à chaque essai.

## Runbook bénévoles

- **Inscrire des participants déjà admis** (administrateur) — Dans **Espace → Cohortes → Cohorte pilote 2026 → Inscrire des participants**, collez jusqu’à 100 adresses distinctes, puis confirmez. Une cohorte prévue ou active doit avoir un modèle contenant des cours. L’inscription copie ces cours sans créer de candidature ni envoyer d’e-mail. Les comptes de l’équipe et les comptes désactivés sont signalés et ignorés. Une nouvelle saisie de la même adresse conserve le parcours existant.
- **Premier accès et récupération** — Depuis `/connexion`, choisir **Première connexion ou mot de passe oublié ?** et saisir l’adresse inscrite. Le dernier lien dont le transport a accepté l’envoi remplace le précédent. Il est valable 30 minutes. En cas d’échec, le lien précédent reste utilisable jusqu’à sa propre expiration. Un participant invité avec une inscription active peut créer son mot de passe. Un compte actif peut le réinitialiser. Le participant arrive sur **Mon parcours** et peut compléter son nom dans **Paramètres**.
- **Déclarer son avancement** — Pour chaque cours, choisir **Pas commencé**, **En cours** (1 à 99 % facultatif) ou **Terminé** (preuve HTTPS), puis enregistrer. Le mentor voit la progression et valide les preuves. La barre distingue l’avancement déclaré et les preuves validées, pondérés par la durée des cours obligatoires.
- **Inviter un mentor ou un admin** : Espace → Utilisateurs → Inviter. La personne reçoit un lien valable 7 jours ; « Renvoyer l'invitation » en génère un nouveau.
- **Admettre un candidat** : Candidatures → la fiche → Décision (admin) → choisir la cohorte. Le compte participant est créé, son parcours copié depuis le modèle de la cohorte, l'invitation envoyée.
- **Créer une cohorte** : Cohortes → Nouvelle cohorte. Le type doit correspondre au modèle choisi.
- **Modifier le programme** : Parcours → compétences, cours, modèles. Modifier un modèle ne change pas les cohortes en cours (le parcours est copié à l'admission).
- **Mot de passe perdu** : la personne utilise « Mot de passe oublié ». Un admin peut aussi lancer `ADMIN_EMAIL=… ADMIN_PASSWORD=… pnpm db:seed:admin` pour réinitialiser un compte admin.
- **Exporter une cohorte** : le bouton « Exporter en CSV » sur la cohorte (UTF-8 avec BOM, s'ouvre dans Excel et Google Sheets).
- **Mettre à jour « Où en est DANGBE »** : `src/lib/milestones.ts` (statuts, dates, chiffres réels seulement).
- **Ajouter l'équipe sur À propos** : `src/lib/team.ts` (photos dans `public/team/`).
- **Lien de l'enquête employeurs** : variable `NEXT_PUBLIC_SURVEY_URL`. Sans elle, les boutons ouvrent un e-mail.

## Déploiement

Variables d'environnement : voir `.env.example`. Sur Vercel, `DATABASE_URL` (Neon poolée) et `DIRECT_URL` (Neon directe) ; les migrations se lancent à la main avec `pnpm db:migrate:deploy`, jamais dans le build. Vérifier le domaine d'envoi dans Resend (DKIM/SPF) avant le pilote : sans domaine vérifié, Resend n'envoie qu'à l'adresse du compte.

## Polices et icônes

`pnpm fonts` reconstruit les woff2 (Instrument Sans, JetBrains Mono) et les TTF des images Open Graph. `node tools/icons.mjs` régénère les PNG à partir de `public/favicon.svg`.
