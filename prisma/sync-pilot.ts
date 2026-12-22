import { PrismaClient } from '@prisma/client';
import { syncPilot } from './pilot';

const prisma = new PrismaClient();
prisma
  .$transaction((tx) => syncPilot(tx), { timeout: 30000 })
  .then(({ cohort, archived, added }) => {
    console.log(`${cohort.slug} · historique +${archived} · cours attribués +${added}`);
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
