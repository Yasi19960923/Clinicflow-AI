# Interview demonstration (2–3 minutes)

Prep: open https://clinicflow-ai-azure.vercel.app (hosted preview, mock AI) or run locally with `pnpm db:reset && pnpm build && pnpm start`. Open the landing page and have `/demo` ready in a second tab. On the hosted preview, a free Supabase project may need a moment to wake after inactivity.

1. **(0:00) Dashboard** — Launch Interactive Demo → isolated sandbox banner; KPIs and charts computed from the database (labeled synthetic). *"Every number is a SQL query with a documented definition."*
2. **(0:20) WhatsApp inquiry** — `/demo` simulator: "How much is a laser consultation?" → approved price. *"This payload is Meta-shaped and goes through the same signature-checked parser and pipeline as production."*
3. **(0:40) AI booking** — "I'd like to book a laser consultation at Downtown" → "1" → "YES" → reference. *"The model can only propose; the server books after an explicit YES, inside a transaction protected by an exclusion constraint."*
4. **(1:00) CRM update** — open the lead: stage BOOKED, score breakdown (+30 appointment request…), stage history.
5. **(1:15) Reminder workflow** — Run reminder (Scenario E) → Automations → WF04 execution timeline; show `n8n/workflows` and mention 12/12 imported and executed against the app with n8n 2.49.9.
6. **(1:35) Handover** — "Is laser safe if I'm pregnant?" → fixed safety reply → `/handover` → inbox "Human owns conversation" → reply as staff.
7. **(1:55) Reliability & security** — Fire 5 concurrent bookings (1 succeeds) and Probe another tenant (0 rows, RLS rejection); Settings → Roles & permissions matrix.
8. **(2:20) Analytics** — `/analytics` metric definitions, AI usage, workflow success rates; switch to Arabic for RTL.

Close: *"This is the deployed preview on Vercel and Supabase. External providers are implemented behind interfaces but not live-tested, and the demo is honest about what is simulated."*
