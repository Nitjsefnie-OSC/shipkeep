import { type AddressInfo, createServer, type Server, Socket } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { AppConfig } from '../config/app-config';
import { JobQueue } from '../jobs/job-queue';

import { utcPool } from './utc-session';

const SCRIPT = resolve(__dirname, '../../../../../deploy/postgres/provision-runtime.mjs');

// Each connects to a socket that hangs up at once: what counts is what the driver asks of it first.
describe('TCP keepalives on the connections to PostgreSQL', () => {
  let server: Server;
  let url: (login: string) => string;
  beforeAll(async () => {
    server = createServer((socket) => socket.destroy());
    await new Promise<void>((listening) => server.listen(0, '127.0.0.1', listening));
    const { port } = server.address() as AddressInfo;
    url = (login) => `postgresql://${login}:fixture@127.0.0.1:${String(port)}/shipkeep`;
  });
  afterAll(() => new Promise((closed) => server.close(closed)));
  afterEach(() => vi.restoreAllMocks());

  it.each<[string, () => Promise<unknown>]>([
    ['the Prisma pool', () => utcPool(url('shipkeep_app')).connect()],
    [
      'the job queue',
      () =>
        new JobQueue({
          get: () => ({ expose: () => url('shipkeep_app') }),
        } as unknown as AppConfig).onModuleInit(),
    ],
    [
      'the provisioning of the runtime login',
      async () => {
        const { provisionRuntime } = (await import(
          /* @vite-ignore */ pathToFileURL(SCRIPT).href
        )) as { provisionRuntime: (env: Record<string, string>) => Promise<void> };
        await provisionRuntime({
          MIGRATION_DATABASE_URL: url('shipkeep_admin'),
          DATABASE_URL: url('shipkeep_app'),
        });
      },
    ],
  ])('%s probes a silent server after 60 seconds', async (_name, connect) => {
    const keepAlive = vi.spyOn(Socket.prototype, 'setKeepAlive');
    await expect(connect()).rejects.toThrow();
    expect(keepAlive).toHaveBeenCalledWith(true, 60_000);
  });
});
