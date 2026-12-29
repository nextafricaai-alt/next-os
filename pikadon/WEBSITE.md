# Putting this app on the website at /app

Today `/app` on the website is **Pikadon OS**, a working app with its own Supabase project. It stays until step 7.
Nothing here uploads anything by itself.

## Before the switch

1. **Decide what happens to Pikadon OS's records.** Children, attendance, incidents, invoices and messages stay in its
   Supabase project. They do not move to the new app by themselves. Export what you must keep.
2. **Decide who reads website enquiries.** The "book a visit" and "request a campus" forms save into Pikadon OS's
   database (`enquiries` and `location_requests`), and its staff pages are where they are read. After the switch the forms
   still save, but nobody sees them in the new app. Until the website is changed, someone must check those two tables in the
   old project's Supabase **Table Editor** every day. Do not delete or pause that project.
3. Set up the new app's own Supabase project: "Go live" steps 1 to 7 in [README.md](README.md).
   Use the website address plus `/app/` as the Site URL and Redirect URL, with the last slash.
4. Set `SITE_URL` in `web/pikadon/config.js` to the website's address.
5. Tell staff and parents the date, and that they must choose **Create an account** to set a password.
   Old logins do not carry over.

## The switch

6. Run `node pikadon/build-app.mjs`. It must say **Ready to upload** and make `pikadon/dist/app.zip`.
   If the file is called `app-NOT-READY.zip`, do not upload it: nobody could sign in.
7. In Hostinger, open **Files > File Manager > public_html**.
   - Download the `app` folder, `app.html` and `app.txt` as a backup.
   - Make a folder **beside** `public_html`, not inside it, called `old-pikadon-os`. Move those three into it.
   - Upload `app.zip` to `public_html` and extract it there, so you get `public_html/app/index.html`. Delete the zip.
   - Turn on "show hidden files" and check that `public_html/app/.htaccess` is there.
   - Leave every other file alone, including `next_assets`. The website needs it.
8. Check in a private window: "Parent & staff login" opens the new sign-in, `/app/branch` leads to it too, the owner can
   sign in, and a password reset email arrives and returns to `/app/`.

## Undo

Delete `public_html/app`, then move `app`, `app.html` and `app.txt` back from `old-pikadon-os`. The old app works again
with its own records. Anything entered in the new app stays in the new project.

If the website is ever published again from its source, it will put Pikadon OS back. Remove its `/app` pages there first.
