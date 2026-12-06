# Aurora AI

Development branch: `feature/aurora-ai`.

Set backend environment variables (never commit actual secrets):

```env
AI_ENABLED=true
AI_PROVIDER=mock
GEMINI_API_KEY=
GEMINI_MODEL=
```

For live mode set `AI_PROVIDER=gemini`, a newly rotated `GEMINI_API_KEY`, and `GEMINI_MODEL` to a model available to your account supporting generateContent. Configure frontend `NEXT_PUBLIC_AURORA_GRAPHQL_URL` to the backend GraphQL URL. Open `/ai` after signing in. Existing MongoDB connection is used. The latest 20 prior messages are sent to Gemini in live mode; disclose this to users before production use.

## Verification checklist (not yet executed)

- Backend and frontend build and lint.
- Mock chat creates a conversation; refresh and reopen it; send a follow-up; rename and delete.
- Another account cannot read, modify, or delete that conversation.
- Invalid JWT, invalid input, disabled mode and rate limit return appropriate errors.
- Gemini live mode responds in Uzbek, Korean and English; invalid key and timeout fail safely.
- Confirm CORS, production environment, logging redaction and database indexes.

Current limits: JSON responses, not SSE; browser Stop waiting does not cancel upstream processing. Rate limit is process-local. History list returns latest 100 conversations; each conversation allows 100 messages. No live listing tools, long-term memory, or autonomous bookings. No production deployment or merge until verification.