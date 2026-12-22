import { PrismaClient } from '@prisma/client';
import { inspectPilot, PilotConflict, syncPilot } from './pilot';

const prisma = new PrismaClient();

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--check')) {
    throw new PilotConflict('Option invalide. Utiliser pnpm db:pilot ou pnpm db:pilot --check.');
  }
  const result = await prisma.$transaction(
    async (tx) => {
      if (args[0] === '--check') {
        await tx.$executeRaw`SET TRANSACTION READ ONLY`;
        const { enrollments, pendingHistory } = await inspectPilot(tx);
        return `Contrôle sans écriture · ${enrollments.length} inscriptions · ${pendingHistory} preuves historiques en attente`;
      }
      const { cohort, archived, added, pendingHistory } = await syncPilot(tx);
      return `${cohort.slug} · historique +${archived} · cours attribués +${added} · ${pendingHistory} preuves historiques en attente`;
    },
    { timeout: 30000, isolationLevel: args[0] === '--check' ? 'RepeatableRead' : 'ReadCommitted' },
  );
  console.log(result);
}

main()
  .catch((error: unknown) => {
    console.error(
      error instanceof PilotConflict
        ? error.message
        : 'Échec du contrôle ou de la synchronisation du pilote.',
    );
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
