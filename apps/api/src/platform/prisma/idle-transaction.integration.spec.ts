import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Secret } from '@shipkeep/domain';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { Client } from 'pg';
import { v7 as uuidv7 } from 'uuid';
import { parse } from 'yaml';

import { PURGE_TIMEOUT_MS } from '../../modules/privacy/infrastructure/prisma-purge.store';
import { applyMigrations } from '../../testing/apply-migrations';
import { POSTGRES_TEST_IMAGE } from '../../testing/postgres-image';
import { runtimeDatabase } from '../../testing/runtime-database';
import { AppConfig } from '../config/app-config';
import type { ParsedConfig } from '../config/config.schema';

import { PrismaService } from './prisma.service';
import { PrismaUnitOfWork } from './prisma-unit-of-work';

const COMPOSE = resolve(__dirname, '../../../../../deploy/control-plane/compose.yml');
const LOCK = 624;

// With the settings of the control plane's own PostgreSQL, so never the database of the CI service.
describe('a session left idle inside a transaction (#624)', () => {
  let container: StartedPostgreSqlContainer;
  let admin: Client;
  let closeRuntime: () => Promise<void>;
  let prisma: PrismaService;
  let database: PrismaUnitOfWork;

  beforeAll(async () => {
    const compose = parse(readFileSync(COMPOSE, 'utf8'), { merge: true }) as {
      services: { postgres: { command: string[] } };
    };
    container = await new PostgreSqlContainer(POSTGRES_TEST_IMAGE)
      .withCommand(compose.services.postgres.command)
      .start();
    const url = container.getConnectionUri();
    await applyMigrations(url, resolve(__dirname, '../../../prisma/migrations'));
    admin = new Client({ connectionString: url });
    await admin.connect();
    const runtime = await runtimeDatabase(url);
    closeRuntime = runtime.close;
    prisma = new PrismaService(
      new AppConfig(
        new ConfigService<ParsedConfig, true>({ DATABASE_URL: new Secret(runtime.url) }),
      ),
    );
    database = new PrismaUnitOfWork(prisma);
  });
  afterAll(async () => {
    await prisma.$disconnect();
    await closeRuntime();
    await admin.end();
    await container.stop();
  });

  const lockIsFree = async () =>
    (
      await admin.query<{ free: boolean }>('SELECT pg_try_advisory_xact_lock($1) AS free', [LOCK])
    ).rows.at(0)?.free;

  /** Takes a lock, then does nothing for longer than PostgreSQL allows this one transaction. */
  const stuck = async (lock: (boolean | undefined)[]) => {
    await database.client
      .$queryRaw`SELECT set_config('idle_in_transaction_session_timeout', '200', true)`;
    await database.client.$queryRaw`SELECT pg_advisory_xact_lock(${LOCK}::bigint)::text`;
    lock.push(await lockIsFree());
    await wait(1000);
    lock.push(await lockIsFree());
    await database.client.$queryRaw`SELECT 1`;
  };
  const pid = async () =>
    (await database.client.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`).at(0)?.pid;

  it('is ended by PostgreSQL, after longer than the longest transaction of the control plane', async () => {
    const { rows } = await admin.query<{ bound: number }>(
      "SELECT setting::int AS bound FROM pg_settings WHERE name = 'idle_in_transaction_session_timeout'",
    );
    expect(rows.at(0)?.bound).toBeGreaterThan(PURGE_TIMEOUT_MS);

    const client = new Client({ connectionString: container.getConnectionUri() });
    // Not once(): pg emits a second error when the connection closes, which would go unhandled.
    const ended = new Promise((done) => client.on('error', done));
    await client.connect();
    await client.query('SET idle_in_transaction_session_timeout = 200');
    await client.query('BEGIN');
    expect(await ended).toMatchObject({ code: '25P03', severity: 'FATAL' });
  });

  it('fails its command and frees its locks, and the next command gets another session', async () => {
    const organization = uuidv7();
    let before: number | undefined;
    const inTenant: (boolean | undefined)[] = [];
    await expect(
      database.runTenant(organization, async () => {
        before = await pid();
        await stuck(inTenant);
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(inTenant).toEqual([false, true]);

    const outside: (boolean | undefined)[] = [];
    await expect(database.run(() => stuck(outside))).rejects.toThrow();
    expect(outside).toEqual([false, true]);

    const after = await database.runTenant(organization, pid);
    expect(before).toBeDefined();
    expect(after).toBeDefined();
    expect(after).not.toBe(before);
  });
});
