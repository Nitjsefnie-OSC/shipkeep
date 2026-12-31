// Runs before every integration, browser and real server test file. Environment values are set by
// each test once its database is known; this only loads what libraries need before any import, and
// keeps the tests away from a database that is not theirs to erase.
// @peculiar/x509 needs reflect-metadata before it is imported.
import 'reflect-metadata';

// An inherited DATABASE_URL may be a developer's: Nx loads the one in `.env`. Only this variable
// names a database that is safe to wipe. Without it, each test file starts a container.
const disposable = process.env['SHIPKEEP_DISPOSABLE_DATABASE_URL'];
if (disposable) process.env['DATABASE_URL'] = disposable;
else delete process.env['DATABASE_URL'];
