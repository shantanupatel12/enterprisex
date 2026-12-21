#!/bin/sh
# Re-seeds the demo database, then runs the browser walkthrough against a running app (BASE, default http://localhost:4000).
cd "$(dirname "$0")/../apps/api" && psql "$DATABASE_URL" -qc 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;' && npx tsx src/seed.ts && cd ../.. && node e2e/smoke.cjs
