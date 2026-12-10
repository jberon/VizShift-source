#!/bin/bash
set -e
# This source workspace needs development tools even with NODE_ENV=production.
# Keep inclusion local to this command; packaged runtime installs still omit dev.
npm install --include=dev
# db:push only runs when an MSSQL_CONNECTION_STRING is configured.
# The Replit environment is PORTAL_ONLY (no MSSQL); production on-prem
# operators run `npm run db:push` themselves against their SQL Server.
if [ -n "$MSSQL_CONNECTION_STRING" ]; then
  npm run db:push
else
  echo "post-merge: MSSQL_CONNECTION_STRING not set — skipping db:push (PORTAL_ONLY env)."
fi
