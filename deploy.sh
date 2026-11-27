#!/usr/bin/env bash
set -euo pipefail
git pull --ff-only origin master
npm ci --include=dev
npm run build
pm2 startOrReload process.config.js --env production
