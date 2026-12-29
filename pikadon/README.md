# Pikadon

Runs a childcare centre day to day. Phase 1: children's files, enrolment, sign-in and sign-out,
daily log, medication, absences, incidents, rooms and staff access.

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

Open http://localhost:3100 and choose a person. The data is invented and stays in `pikadon/.demo-data`.
`node dev-server.mjs --reset` starts again. `npm test` runs the tests.

## Go live

1. **Create a new Supabase project** used only by Pikadon. Do not reuse a schools project.
2. **Authentication > Sign In / Providers > Email: keep "Confirm email" ON.** Staff access is matched by
   confirmed email. With it off, anyone who knows a staff email could take over that person's access.
   Set the minimum password length to 10.
3. **Authentication > URL Configuration:** add the app's address, for example
   `https://nextos.nextafrica.ai/pikadon/`, as the Site URL and as a Redirect URL.
4. **Authentication > SMTP:** connect your own email sender. Supabase's built-in one only suits testing.
5. **SQL Editor:** run `supabase/001_phase1.sql`, then `supabase/002_medication.sql`, once each.
6. **Create the first owner.** Change the four values, then run:

   ```sql
   with o as (insert into organisations (name) values ('Pikadon') returning id),
        c as (insert into centres (org_id, name, code) select id, 'Pikadon Main', 'MAIN' from o)
   insert into members (org_id, full_name, email, role)
   select id, 'Owner Name', 'owner@example.com', 'owner' from o;
   ```

7. **Settings > API:** copy the project URL and the anon (public) key into `web/pikadon/config.js`.
   Never use the `service_role` key.
8. Deploy, open the app, choose **First time here?** and use the owner's email. Then add rooms and staff in Settings.
9. Turn on database backups before entering real children.

Before real use, set each room's children-per-staff number to your regulator's limit.
