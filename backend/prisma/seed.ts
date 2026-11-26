/**
 * Seeds the single local user used in AUTH_MODE=local (MVP).
 * Safe to run repeatedly (upsert).
 */
import { loadRootEnv } from '../src/config/env';
loadRootEnv();
import { PrismaClient } from '@prisma/client';
import { LOCAL_USER_EMAIL, LOCAL_USER_ID } from '../src/auth/local-user';

const prisma = new PrismaClient();

async function main(): Promise<void> {
  const user = await prisma.user.upsert({
    where: { id: LOCAL_USER_ID },
    update: {},
    create: { id: LOCAL_USER_ID, email: LOCAL_USER_EMAIL, displayName: 'Local Creator' },
  });
  console.log(`Seeded local user ${user.email} (${user.id})`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
