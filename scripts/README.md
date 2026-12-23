# TradeBase tooling

Run commands from the repository root. Use npm for this project.

| Task | Entry point |
| --- | --- |
| App tests and static checks | `npm test -- --runInBand`, `npm run typecheck`, `npm run lint` |
| Local SQLite constraints | `python scripts/check_local_schema.py` |
| Worker and Firebase bridge tests | `npm run test:api`, `node --test api/scripts/check-firebase-bridge.mjs` |
| PostgreSQL migrations and sync | [Backend checks](../api/scripts/) and [local setup](../docs/CLOUD_DEVELOPMENT.md) |
| Firebase provider and hosted preflight | [auth/](auth/) |
| Browser flows, Google sign-in and usability | [browser/](browser/) |
| Web preview and screenshots | `npm run export:web`, `node scripts/serve-web.mjs`, `npm run shot` |
| Performance and sync harnesses | [Performance notes](../docs/PERFORMANCE_REPORT.md) and [sync test report](../docs/PHASE4_SYNC_TEST_REPORT.md) |
| Operator backups | [Backup procedure](../docs/FREE_PLAN_OPERATOR_BACKUP.md) |

Browser and hosted checks can require a running app or credentials. Check the target before using them. Keep disposable reports under `.tmp/` and private backups outside the checkout.
