import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { DEMO_EMAIL, DEMO_PASSWORD, seedDemo } from '../src/demo/seedDemo';

const prisma = new PrismaClient();

seedDemo(prisma)
  .then((created) => {
    console.log(
      created ? 'Demo account created.' : 'Demo account already exists, nothing changed.',
    );
    console.log(`Sign in with ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  })
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
