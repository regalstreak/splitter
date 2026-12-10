#!/usr/bin/env bash
# Build the web app against the production API and deploy it to Vercel (gosplitter.com).
# One-time: `npx vercel login`. The project link lives in apps/mobile/.vercel (git-ignored).
set -euo pipefail
cd "$(dirname "$0")/.."
EXPO_PUBLIC_API_URL="${EXPO_PUBLIC_API_URL:-https://api.gosplitter.com}" pnpm build:web
cp vercel.json dist/
mkdir -p dist/.vercel && cp .vercel/project.json dist/.vercel/
npx -y vercel@latest deploy --prod --yes --cwd dist
