// Lost your phone? Turns 2FA off for a user and signs out every device.
// The next login will ask you to set up 2FA again with a new QR code.
//
// Usage (from E:\FinDesk, on the machine that runs the API):
//   npm run auth:reset-2fa -w @findesk/api -- you@example.com
//
// It needs direct access to the database and .env, so only someone with access to the
// server can run it - that is what keeps it safe.
import { PrismaClient } from '@prisma/client';
import { loadConfigFromEnvFile } from '../config/env';
import { createAuthService } from '../modules/auth/service';

async function main() {
  const email = process.argv[2];
  if (!email) {
    console.error('Usage: npm run auth:reset-2fa -w @findesk/api -- <email>');
    process.exit(1);
  }
  const config = loadConfigFromEnvFile();
  const db = new PrismaClient();
  try {
    await createAuthService({ db, config }).resetTotp(email);
    console.log(`2FA has been reset for ${email}. All sessions were signed out.`);
    console.log('Sign in again and scan the new QR code with your authenticator app.');
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
