# Handover packages: setup

Do these in order. Nothing changes for clients until step 4.

## 1. Database (once)
1. Open Supabase and choose the **NEXT OS** project, `llxhvqkkgftqwefmrofn`.
2. SQL Editor > New query. Paste all of `supabase-handover-packages.sql` and press Run.
3. Expect 3 rows, each with `protected` = true and `public_access` = false.

## 2. Secret key (once)
1. In PowerShell, this puts a new random key on your clipboard without showing it:
   `$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard`
2. Save it in your password manager as "NEXT OS HANDOVER_KEY".
3. Cloudflare > Workers & Pages > `nextos-sentinel` > Settings > Variables and Secrets > Add.
   Type **Secret**, name `HANDOVER_KEY`, paste the value, then Deploy.

Never change or delete this key: saved packages cannot be opened without it.
Never put it in this repo, a chat or an email.

## 3. Worker
Check first that the live Worker has nothing newer than this repo. Then, from `cloudflare-worker/`:
`npx wrangler deploy --config wrangler.toml`

## 4. Website
Merge the branch into `main`. GitHub then updates https://nextos.nextafrica.ai by itself.

## 5. Try it with made-up details
Communications > Handover packages > New package. Open the link on a phone, try a wrong
passcode, then the right one, then Revoke it and check that the link stops working.

## Good to know
- Only emails in `PLATFORM_ADMINS` (`wrangler.toml`) can manage packages. The website sign-in
  (`web/auth-gate.js`) has its own list, so add a new person in both.
- The link and passcode are shown once. If one is lost, make a new one.
- 5 wrong passcodes lock the page for 15 minutes. After 3 locks it stays frozen until staff press Unlock.
- Edits show the next time the client opens the page. The page locks itself after 30 minutes.
- Tests: `node cloudflare-worker/tests/run.mjs`
