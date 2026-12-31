const DEVELOPER = 'postgresql://shipkeep:fixture@localhost:5432/shipkeep';
const DISPOSABLE = 'postgresql://shipkeep:fixture@localhost:5432/shipkeep_test';

describe('the database that the integration tests erase', () => {
  beforeEach(() => {
    vi.resetModules();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['nothing is set', undefined, undefined, undefined],
    ['only DATABASE_URL is set', DEVELOPER, undefined, undefined],
    ['the disposable address is empty', DEVELOPER, '', undefined],
    ['only the disposable address is set', undefined, DISPOSABLE, DISPOSABLE],
    ['both are set', DEVELOPER, DISPOSABLE, DISPOSABLE],
  ])('is never the one of DATABASE_URL: %s', async (_, inherited, disposable, expected) => {
    vi.stubEnv('DATABASE_URL', inherited);
    vi.stubEnv('SHIPKEEP_DISPOSABLE_DATABASE_URL', disposable);
    await import('./test-setup.integration.js');
    expect(process.env['DATABASE_URL']).toBe(expected);
  });
});
