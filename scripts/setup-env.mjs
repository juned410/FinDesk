// Creates .env from .env.example with freshly generated secrets. Never overwrites an existing .env.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const target = new URL('../.env', import.meta.url);
const example = new URL('../.env.example', import.meta.url);

if (existsSync(target)) {
  console.log('.env already exists - leaving it unchanged.');
  process.exit(0);
}

// SQL Server requires upper + lower + digit + symbol. Avoid ; = { } ' which break connection strings.
const sqlPassword = () => `Fd${randomBytes(12).toString('hex')}Aa9!`;

const text = readFileSync(example, 'utf8')
  .replaceAll('__DB_APP_PASSWORD__', sqlPassword())
  .replaceAll('__MSSQL_SA_PASSWORD__', sqlPassword())
  .replace('__SESSION_SECRET__', randomBytes(48).toString('base64url'))
  .replace('__DATA_ENCRYPTION_KEY__', randomBytes(32).toString('base64'));

writeFileSync(target, text);
console.log('Created .env with fresh random secrets.');
