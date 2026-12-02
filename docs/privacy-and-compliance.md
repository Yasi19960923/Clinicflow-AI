# Privacy and compliance boundaries

**This portfolio application is synthetic-data-only.** It must not be deployed for real patient use without an independent regulatory, privacy, security, clinical and vendor assessment. No certification or compliance is claimed — not DHA, DoH, MOHAP, HIPAA, GDPR, UAE PDPL, or any healthcare security certification.

## Safe defaults
`APP_MODE=demo`, `LIVE_MESSAGING_ENABLED=false`, `REAL_PATIENT_DATA_ENABLED=false` (the app refuses to start if set to true). Demo contacts are flagged `is_synthetic`. OpenAI calls use `store: false` (this reduces application-state storage at the provider but does **not** guarantee zero retention — review OpenAI's data controls).

## Data inventory
| Category | Where | Purpose | Notes |
|---|---|---|---|
| Staff identity (name, email, password hash) | `auth.users`, `profiles` | Authentication | bcrypt; sessions revocable |
| Contact identifiers (name, phone, email, social IDs, language) | `contacts` | Administrative communication | Minimum necessary; no IDs/passports/cards requested |
| Consent & preferences | `contact_preferences`, `consent_events` | Lawful messaging, opt-out | Append-only history |
| Conversations & messages | `conversations`, `messages` | Customer service | May contain whatever customers type — the AI warns against sharing health details |
| Leads, scores, notes | `leads`, `lead_*` | Sales administration | Score uses no sensitive characteristics |
| Appointments | `appointments` | Scheduling | Administrative notes only |
| AI logs | `ai_interactions`, `ai_usage_events` | Monitoring & cost | Tool names/status only; no prompts or message content stored |
| Webhook events | `webhook_events` | Dedup & audit | Message text not stored (type/timestamp only) |
| Audit logs | `audit_logs` | Accountability | Redacted metadata, hashed IPs where used |
| Rate-limit buckets | `private.rate_limits` | Abuse prevention | Hashed IP identifiers |

## Data flows
```mermaid
flowchart LR
  Cust[Customer] -->|WhatsApp / widget / email| App[ClinicFlow app]
  App --> DB[(PostgreSQL — hosting region per deployment)]
  App -->|message text + approved KB excerpts| LLM[OpenAI — only when configured]
  App -->|template messages| Meta[Meta WhatsApp — only in live mode]
  App -->|minimal event: service + reference| Cal[Calendar provider — mock by default]
  App -->|ids & non-sensitive fields| N8N[n8n — self-hosted]
```

## Retention
Configurable per organization in Settings → Privacy (`retention_policies`): messages (default 365 days, bodies redacted after expiry), webhook payloads (30), AI interaction logs (90), audit logs (730). Enforcement: the daily `retention_purge` job (built-in scheduler) deletes or redacts expired rows and records an audit entry; mock emails are deleted after 30 days (auth emails after 7). **Limitations:** database backups, point-in-time recovery, log drains, provider-side copies (OpenAI, Meta, email, calendar) and n8n execution history (pruned after 7 days in `docker-compose.yml`) are outside this job.

## Data subject requests
Settings → Privacy: **Export** a contact's data as JSON and **Erase** (anonymize identifiers, redact message bodies and notes, cancel future messaging; aggregate counts and the audit trail remain). Both are audited.

## UAE assessment items before any real use
- Federal Law No. 2 of 2019 (ICT in health fields): health-data localization inside the UAE and conditions for transfer; hosting region of database, backups and logs.
- Federal Decree-Law No. 45 of 2021 (PDPL) and its implementing regulations; free-zone regimes (DIFC, ADGM) where applicable.
- DHA (Dubai), DoH (Abu Dhabi) and MOHAP requirements for health information systems, patient communication and data-sharing.
- Meta WhatsApp Business messaging and commerce policies; template approval; opt-in requirements.
- AI provider data-processing terms, retention, sub-processors and region; vendor assessments for Supabase, Vercel, n8n hosting, email and calendar providers.
- Clinical governance for any patient-facing automation; incident response and breach notification duties.

## Incident response (outline)
1. Detect (alerts, audit anomalies, dead-letter spikes) → 2. Contain (revoke sessions, rotate secrets per `SECURITY.md`, disable AI / live messaging via settings or env) → 3. Assess scope using audit logs and correlation IDs → 4. Notify affected organizations and authorities per applicable law → 5. Recover and document root cause → 6. Add regression tests.
