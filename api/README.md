# TradeBase backend

| Folder | Purpose |
| --- | --- |
| `scripts/` | Local PostgreSQL, sync, Firebase bridge and cloud HTTP checks run from the repository root |
| `worker/` | Cloudflare Worker entry point, API and file handlers, Wrangler configuration and Node tests |
| `neon/` | Neon bootstrap, database functions, Firebase verification and PostgreSQL acceptance tests |
| `supabase/` | Historical Supabase configuration and Edge Functions, shared PostgreSQL migration chain and SQL tests |

Run Worker tests from the repository root with `npm ci --prefix api/worker` followed by `npm run test:api`. Wrangler resolves the Worker entry point and its sibling Neon module from this layout. See the [current checkpoint](../docs/CURRENT_CHECKPOINT.md) for the hosted configuration and [cloud development notes](../docs/CLOUD_DEVELOPMENT.md) for local SQL testing.

For the legacy Supabase CLI, use `api/` as the working directory so it can find `supabase/config.toml`. Keep mobile environment files with the Expo project at the repository root. Client-side authentication, SQLite and the offline sync queue live in `src/`.
