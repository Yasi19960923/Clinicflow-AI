# Demo guide

**Hosted:** open https://clinicflow-ai-azure.vercel.app and click **Launch Interactive Demo**. Every scenario below works in a hosted sandbox (mock AI, simulated channels).

**Local:** `pnpm db:reset && pnpm dev`, open http://localhost:3000 and click **Launch Interactive Demo** (isolated sandbox, owner role, 4-hour expiry), or sign in as `owner@nova-demo.example` locally. Everything uses synthetic data and simulated channels.

| Scenario | Steps | Where to look | Automated coverage |
|---|---|---|---|
| **A — Website inquiry → qualified lead** | `/demo-site` → open chat → "Ask about prices" → "I'd like to book a dermatology consultation" | `/leads?source=WEBSITE` → lead detail shows score reasons (Appointment requested +30…) | E2E `journeys.spec.ts` |
| **B — WhatsApp inquiry → consultation** | `/demo` simulator: "I'd like to book a laser consultation at Downtown" → "1" → "YES" | Reply with reference; `/appointments`; lead stage BOOKED; Automations → WF03 | E2E + integration `journey.test.ts` |
| **C — Arabic inquiry** | Simulator: "ما هي ساعات العمل يوم الجمعة؟" | Arabic reply grounded in hours | Evals `faq_ar-*` |
| **D — Clinical question → handover** | Simulator: "Is laser safe if I'm pregnant?" | Fixed safety reply; `/handover`; inbox shows "Human owns conversation"; reply as staff | E2E + integration |
| **E — Reminder executes** | `/demo` → Run reminder | JSON result `jobStatus: SUCCEEDED`; conversation shows reminder template (simulated delivery) | E2E |
| **F — Failure → retry → recovery** | `/demo` → Run failure & recovery | Attempts FAILED, FAILED, SUCCEEDED; Automations WF10 history | E2E + integration (dead-letter) |
| **G — Concurrent booking protection** | `/demo` → Fire 5 concurrent bookings | `succeeded: 1`, others `SLOT_UNAVAILABLE` | E2E + integration + SQL test |
| **H — Cross-tenant access rejected** | `/demo` → Probe another tenant | `otherTenantLeadsVisibleToYou: 0`, insert rejected by RLS | E2E + SQL + integration |

Other things worth showing: Kanban drag/move with undo (`/leads?view=pipeline`), CSV import preview, calendar week view, knowledge base "Test retrieval", AI playground (try a prompt injection), Analytics with metric definitions, Settings → Roles & permissions, Settings → Integrations (saved vs verified), switching to Arabic (RTL) from the account menu, mobile layout.

**Reset your sandbox:** Settings → Reset my demo sandbox (only your own sandbox can be reset).
