// Pikadon's own Supabase project (not the one the schools use).
// Both values are public by design: Supabase > Project Settings > API.
// Never put the service_role key here.
export const SUPABASE_URL = '';
export const SUPABASE_ANON_KEY = '';

// Optional. The NEXT server that writes Nia's summaries for owners. Leave empty to turn them off.
// It must also be allowed under connect-src in index.html (the NEXT address already is).
export const NIA_URL = '';

// The public website. Change this when it moves to its final address. Empty hides the links to it.
export const SITE_URL = 'https://lightseagreen-alpaca-769934.hostingersite.com/';

// Which account buttons the live sign-in page shows: 'google', 'apple', 'azure' (Microsoft).
// Add one only after switching it on in Supabase > Authentication > Sign In / Providers.
export const SIGN_IN_WITH = [];
