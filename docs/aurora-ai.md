# Aurora AI — deployment and verification

Both repositories use `feature/aurora-ai`. Merge only after CI and end-to-end verification.

## Local development (no deployment required)

Use Node.js 22, npm for AURORA, Yarn Classic 1.22 for aurora-next, and your existing local/development MongoDB database and application credentials.

Open two terminals, keeping any existing uncommitted work and local environment files safe:

```bash
git clone -b feature/aurora-ai https://github.com/kazakov7/AURORA.git
cd AURORA
npm ci
```

Keep the backend's existing environment settings (including SECRET_TOKEN and MONGO_DEV). Set or update the following entries in the backend's untracked .env:

```env
NODE_ENV=development
AURORA_PORT=3007
CORS_ALLOWED_ORIGIN=http://localhost:3000
AI_ENABLED=true
AI_PROVIDER=mock
AI_DAILY_USER_LIMIT=50
AI_DAILY_GLOBAL_LIMIT=500
```

Start backend: `npm run start:dev`. In a second terminal:

```bash
git clone -b feature/aurora-ai https://github.com/kazakov7/aurora-next.git
cd aurora-next
yarn install --frozen-lockfile
```

In frontend's untracked .env.local, set:

```env
NEXT_PUBLIC_AURORA_API_URL=http://localhost:3007
NEXT_PUBLIC_AURORA_GRAPHQL_URL=http://localhost:3007/graphql
NEXT_PUBLIC_AURORA_SOCKET_URL=ws://localhost:3007
```

Start frontend: `yarn dev`. Open http://localhost:3000/ai after signing into Aurora (or create a local account). Verify mock chat before enabling Gemini. Switch the backend to gemini mode with a rotated key and supported model, then restart the backend. No frontend secret is required.

## Backend environment

```env
AI_ENABLED=true
AI_PROVIDER=mock
GEMINI_API_KEY=
GEMINI_MODEL=
AI_DAILY_USER_LIMIT=50
AI_DAILY_GLOBAL_LIMIT=500
```

For live mode set `AI_PROVIDER=gemini`, a newly rotated `GEMINI_API_KEY` and `GEMINI_MODEL` to a model available to your Google account that supports streamGenerateContent and function calling. Never commit credentials. Existing MongoDB and JWT settings are required. Set CORS_ALLOWED_ORIGIN to the deployed frontend origin. Ensure MongoDB indexes on AiConversation, AiMemory and AiUsage are created (particularly the unique daily counter index). Ensure the deployment proxy does not buffer SSE. Request budgets count chat requests, not tokens or dollars; a request can make up to three model calls. Set provider billing quotas separately.

## Frontend
Set NEXT_PUBLIC_AURORA_GRAPHQL_URL to the backend GraphQL URL. Install dependencies and build both repositories. Sign in and choose Aurora AI from the navigation or open /ai. The interface supports en/ko/uz, saved conversations, streaming, stop, regenerate, safe Markdown subset, catalog cards and optional travel preferences.

## Privacy and safety
The last 20 prior messages, current message, optional user-entered preferences and public catalog tool results are sent to Gemini in live mode. Never send sensitive information. Publish the applicable privacy notice before enabling live use. Saved preferences and conversations can be deleted from Aurora; this does not guarantee deletion by Google. Admin usage endpoint returns daily aggregate request counts, not chat contents. Chat history is limited to 100 conversations in the sidebar, 100 messages per conversation. Stop cancels upstream fetch when disconnect is detected; a write already completed may still appear in history. Prices and inventory are snapshots; checkout must verify them. No AI-initiated payments or booking mutations.

## CI verification and local acceptance
- Backend build and 8 AI unit tests passed: https://github.com/kazakov7/AURORA/actions/runs/47681692007.
- Frontend Yarn build and dictionary checks passed: https://github.com/kazakov7/aurora-next/actions/runs/47681796145. Use Yarn Classic rather than the stale npm lockfile.
- Local commands: backend npm ci, npm run build, npm test -- --runInBand --testPathPattern=components/ai; frontend yarn install --frozen-lockfile, yarn build, yarn i18n:check.
- The following live/local acceptance tests are still to be performed:
- Sign in, open mock chat, send and regenerate, reload, rename, delete, check cross-account access denial; verify preference save/clear.
- Enable Gemini with a rotated key, test Uzbek/Korean/English, tool calls for hotel dates, tours and destinations, actual catalog card links, interrupted stream and invalid key.
- Test daily budgets and administrator-only usage endpoint; verify unique indexes, CORS and proxy streaming.
- Confirm frontend mobile layout, actual privacy policy, provider billing limits and production monitoring.

The existing supported generateContent/streamGenerateContent REST API is retained to avoid a provider SDK migration. Live compatibility must be verified with the chosen model.
