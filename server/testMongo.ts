import fs from 'fs';
import path from 'path';
import { normalizeEmail } from './auth.ts';
import { MongoDataStore } from './mongoStore.ts';
import { DEFAULT_ADMIN_EMAIL, DEFAULT_DB_NAME, seedDatabaseWithSamples } from './seedData.ts';

export interface ActiveMongoRuntime {
  store: MongoDataStore;
  isInMemoryTest: boolean;
  ready: Promise<void>;
  close: () => Promise<void>;
}

/**
 * Determines whether the server is running in production mode.
 * Handles Cloud Run containers where `npm start` (`node server.ts`) may run
 * without `NODE_ENV=production` explicitly set once `dist/index.html` is built.
 */
export function isProductionRuntime(cwd = process.cwd()): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test') return false;
  if (process.env.npm_lifecycle_event === 'dev') return false;
  return fs.existsSync(path.join(cwd, 'dist', 'index.html'));
}

export async function initMongoRuntime(): Promise<ActiveMongoRuntime> {
  const externalUri = (process.env.MONGODB_URI || '').trim();
  const dbName = (process.env.MONGODB_DB_NAME || DEFAULT_DB_NAME).trim() || DEFAULT_DB_NAME;
  const adminEmail = normalizeEmail(process.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL);
  const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();

  if (externalUri) {
    const store = new MongoDataStore(externalUri, dbName);
    const ready =
      adminPassword.length >= 8
        ? seedDatabaseWithSamples(store, { adminEmail, adminPassword })
            .then((result) => {
              console.log(
                `[MongoDB] Ready (${dbName}) — ensured ${result.seededStories} sample stories and admin account (${result.adminEmail}).`,
              );
            })
            .catch((err) => {
              console.error(
                `[MongoDB] Initial seeding failed (${dbName}):`,
                err instanceof Error ? err.message : err,
              );
            })
        : Promise.resolve();

    return {
      store,
      isInMemoryTest: false,
      ready,
      close: () => store.close(),
    };
  }

  const production = isProductionRuntime();
  const allowInMemory =
    process.env.USE_IN_MEMORY_MONGO === 'true' ||
    (!production && process.env.NODE_ENV !== 'test');

  // Boot a local MongoDB test instance asynchronously so HTTP port binding is never blocked
  if (allowInMemory) {
    const store = new MongoDataStore('', dbName);
    let mongod: { stop: () => Promise<boolean> } | null = null;

    const ready = (async () => {
      try {
        const { MongoMemoryServer } = await import('mongodb-memory-server');
        const instance = await MongoMemoryServer.create({
          instance: { dbName },
        });
        mongod = instance;
        store.setUri(instance.getUri());

        if (adminPassword.length >= 8) {
          try {
            const result = await seedDatabaseWithSamples(store, { adminEmail, adminPassword });
            console.log(
              `[MongoDB Test Instance] Ready (${dbName}) — seeded ${result.seededStories} sample stories and admin account (${result.adminEmail}).`,
            );
          } catch (seedErr) {
            console.error(
              `[MongoDB Test Instance] Seeding failed (${dbName}):`,
              seedErr instanceof Error ? seedErr.message : seedErr,
            );
          }
        } else {
          console.log(
            `[MongoDB Test Instance] Ready (${dbName}). Set ADMIN_PASSWORD in environment to seed the admin account and sample stories.`,
          );
        }
      } catch (err) {
        console.error(
          `[MongoDB Test Instance] Startup failed (${dbName}); continuing without in-memory database:`,
          err instanceof Error ? err.message : err,
        );
      }
    })();

    store.setInitPromise(ready);

    return {
      store,
      isInMemoryTest: true,
      ready,
      close: async () => {
        await store.close();
        if (mongod) {
          await mongod.stop().catch(() => {});
        }
      },
    };
  }

  if (production) {
    console.log(
      '[MongoDB] MONGODB_URI is not set; serving application without cloud database persistence.',
    );
  }

  const unconfigured = new MongoDataStore('', dbName);
  return {
    store: unconfigured,
    isInMemoryTest: false,
    ready: Promise.resolve(),
    close: () => unconfigured.close(),
  };
}
