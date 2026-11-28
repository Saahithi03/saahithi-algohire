import { createDb, runMigrations } from './client.js';
import { seed } from './seed.js';

const { pool, db } = createDb(process.env.DATABASE_URL!);
await runMigrations(db);
await seed(db);
await pool.end();
console.log('verification seed complete');
