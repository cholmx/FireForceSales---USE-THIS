# Project memory

## Product intent & audience

- Bid-finder/alerting tool: monitors watched government bid source pages, ingests bid alert emails, uses AI to read/evaluate them, and notifies signed-in staff.
- Audience: internal staff/team operating the bids workflow.

## Brand personality & voice

- Operational/internal-tool tone; concise, verification-focused status reporting.

## Visual design & UX direction

- App surface includes a **Bids → Sources** area for managing watched pages and allowed alert senders.
- Email acceptance is gated by a sender allowlist configured in-app; nothing is accepted by email until senders are listed.

## Decisions, constraints & rationale

- Backend: Supabase (Postgres + Edge Functions); frontend: Vite + React.
- Edge Functions:
  - `bids-find`: JWT verification **ON** — called only by signed-in staff and the scheduled job.
  - `bids-inbound`: JWT verification **OFF** (set in `supabase/config.toml`), because the email provider cannot authenticate; integrity ensured via `RESEND_WEBHOOK_SECRET` signature check.
- Migration `20261120040000_bid_finder.sql` creates: watched-pages list, email inbox table, AI usage counter, and five settings rows.
- Email receiving stack: Resend webhook (`email.received`) → `bids-inbound`; requires DNS record, webhook URL, and `RESEND_WEBHOOK_SECRET`.
- AI reading: Anthropic Claude; requires `ANTHROPIC_API_KEY`. SAM.gov integration uses optional `SAM_API_KEY`.
- Scheduled execution: GitHub Actions "Daily bid check" — must find bids before sending digest; GitHub secrets required.
- Secrets are managed in the Supabase dashboard, not in-repo.

## Open questions & assumptions

- Assumed the daily GitHub Actions run is the only scheduler; no cron Edge Function in use.
- Exact staff notification/digest delivery channel beyond "digest" is not yet specified.
- `SAM_API_KEY` described as optional; unclear if some bid sources require it.
- No explicit `.bolt/prompt` exists; memory reflects only context inferred from this turn.