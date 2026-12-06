# Aurora AI — deployment and verification

Both repositories use `feature/aurora-ai`. Merge only after CI and end-to-end verification.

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

## Verification (not yet executed)
- npm ci, npm run build in both repositories; backend npm test -- --runInBand --testPathPattern=components/ai; frontend npm run i18n:check.
- Sign in, open mock chat, send and regenerate, reload, rename, delete, check cross-account access denial; verify preference save/clear.
- Enable Gemini with a rotated key, test Uzbek/Korean/English, tool calls for hotel dates, tours and destinations, actual catalog card links, interrupted stream and invalid key.
- Test daily budgets and administrator-only usage endpoint; verify unique indexes, CORS and proxy streaming.
- Confirm frontend mobile layout, actual privacy policy, provider billing limits and production monitoring.

The existing supported generateContent/streamGenerateContent REST API is retained to avoid a provider SDK migration. Google recommends the newer Interactions API for new integrations. Live compatibility must be verified with the chosen model.
