# Kirana Voice Billing

Voice billing app for a family grocery shop: Android (Kotlin/Compose, `android/`) plus a Node/Next.js
server (`server.ts`) with Gemini Live and Supabase.

Read [docs/PROJECT_KNOWLEDGE.md](docs/PROJECT_KNOWLEDGE.md) first: state, known bugs, commands,
next steps. Repository rules are imported below and are mandatory.

@GEMINI.md

## In addition

- `docs/handoff/PHASE3_PLAN.md` is proposed. Implement only the phases the owner has approved.
- Never bill a wrong item or price. If unsure, ask on screen.
- The owner alone runs live database changes, deploys, app signing, phone installs and pushes.
- Never print `.env.local` or ask for keys, PINs or connection strings.
- Say what was not tested.
- After finishing a phase, update `docs/PROJECT_KNOWLEDGE.md` and `docs/handoff/PROGRESS.md`.
