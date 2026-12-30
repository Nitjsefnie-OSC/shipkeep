/**
 * TCP keepalives on every PostgreSQL connection the API opens (#625): a server that vanished without
 * closing them, a host that lost its network for example, otherwise leaves dead connections in the
 * pools until a query fails on one. The first probe goes out after 60 idle seconds, as the server's
 * `tcp_keepalives_idle` in deploy/control-plane/compose.yml; Node.js then sends one each second and
 * gives up after ten. deploy/postgres/provision-runtime.mjs, outside this project, has the same delay.
 */
export const TCP_KEEPALIVE = { keepAlive: true, keepAliveInitialDelayMillis: 60_000 } as const;
