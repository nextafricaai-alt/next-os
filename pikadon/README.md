# Pikadon

Runs one or more childcare centres.

- **Every day:** children's files, enrolment, sign-in and sign-out, daily log, medicine, absences, incidents.
- **Money:** prices, invoices worked out from attendance, payments, receipts, statements, money in and out, reminders.
- **Parents:** their own login with daily updates, photos, messages, milestones and invoices.
- **Staff:** rota with cover, clock-in, leave, hours for payroll.
- **Operations:** menu and allergy check, cleaning, stock, spending approval, repairs, drills.
- **Progress:** skills by age, goals, reports to parents. A person trained in early childhood should check the skills list first.
- **Reminders:** fees, services, medicine, cards and your own notes appear in the parent's app; staff message anyone not on it.
- **Overview:** all centres side by side, finance and budget, licences, optional Nia summary and NEXT OS link.

| Folder | What it holds |
|---|---|
| `web/pikadon/` | The app (plain files, no build step) |
| `pikadon/supabase/` | The database, including who can see and do what |
| `pikadon/tests/` | Tests of those rules, run on a real Postgres engine |

## Try it on this computer

```
cd pikadon
npm install
npm run dev
```

Open http://localhost:3100 and choose a person. The data is invented and stays in `pikadon/.demo-data-8` (the number is how many SQL files there are).
`node dev-server.mjs --reset` starts again. `npm test` runs the tests.

## Go live

1. **Create a new Supabase project** used only by Pikadon. Do not reuse a schools project.
2. **Authentication > Sign In / Providers > Email: keep "Confirm email" ON.** Staff access is matched by
   confirmed email. With it off, anyone who knows a staff email could take over that person's access.
   Set the minimum password length to 10.
3. **Authentication > URL Configuration:** add the app's address, for example
   `https://nextos.nextafrica.ai/pikadon/`, as the Site URL and as a Redirect URL.
4. **Authentication > SMTP:** connect your own email sender. Supabase's built-in one only suits testing.
5. **SQL Editor:** run each file in `supabase/` once, in number order, from `001_phase1.sql` to `008_progress_reminders.sql`.
   `004_parents.sql` also creates the private `photos` storage bucket. Check under **Storage** that it says Private.
6. **Create the first owner.** Change the four values, then run:

   ```sql
   with o as (insert into organisations (name) values ('Pikadon') returning id),
        c as (insert into centres (org_id, name, code) select id, 'Pikadon Main', 'MAIN' from o)
   insert into members (org_id, full_name, email, role)
   select id, 'Owner Name', 'owner@example.com', 'owner' from o;
   ```

7. **Settings > API:** copy the project URL and the anon (public) key into `web/pikadon/config.js`.
   Never use the `service_role` key.
   Optional: to offer Google, Apple or Microsoft sign-in, switch each one on under **Authentication > Sign In / Providers**, then list it
   in `SIGN_IN_WITH`. People get in only if that account uses the email the centre has for them, so Apple's "Hide My Email" will not work.
8. Deploy, open the app, choose **Create an account** and use the owner's email. Then add rooms and staff in Settings.
9. Set prices in **Settings > Prices**, and add licences in **Overview > Licences**.
10. To let a parent in, open the child's contact, add the parent's email and tick app access. They choose
    **Create an account** with that same email.
11. Turn on database backups before entering real children.

Before real use, set each room's children-per-staff number to your regulator's limit.

To put it on the website at `/app`, see [WEBSITE.md](WEBSITE.md).

## Good to know

- Reminders open WhatsApp or SMS with the text filled in. A person presses send; Pikadon sends nothing by itself.
- Parents are not alerted about new messages or photos. They see them when they open the app.
- Pikadon records payments. It does not take money online.
- Payroll gives hours and leave only, not pay, tax or NSSF.
- The menu check matches allergy names and common other names. Kitchen staff must still read the ingredients.

## Optional: NEXT OS and Nia

NEXT OS receives totals only, never a name. This needs the NEXT Worker to be deployed with
`cloudflare-worker/src/pikadon.mjs`.

1. In Pikadon, open **Overview > NEXT OS** as an owner and make a key.
2. In `cloudflare-worker`, add three secrets with `npx wrangler secret put NAME --name nextos-sentinel`:
   `PIKADON_URL` and `PIKADON_ANON_KEY` (as in `config.js`), and `PIKADON_LINK_KEY` (the key from step 1).
3. Deploy the Worker: `npx wrangler deploy --config wrangler.toml`.
4. For Nia summaries, set `NIA_URL` in `web/pikadon/config.js` to the Worker's address. Totals and centre names are
   sent to the AI service the Worker uses. Without this, the plain list of actions still works.
