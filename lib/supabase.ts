/**
 * supabase.ts
 *
 * Server-side Supabase client. Uses the service role key so API routes can
 * write run/property/evidence records without going through row-level
 * security policies meant for browser clients.
 *
 * NEVER import this file into a "use client" component — the service role
 * key must stay server-side only. If you later add a browser-facing client
 * (e.g. for auth or reading run history directly from the client), create a
 * separate lib/supabase-browser.ts using NEXT_PUBLIC_SUPABASE_ANON_KEY instead.
 */

import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

export function getSupabaseServerClient() {
  if (!supabaseUrl || !supabaseServiceKey) {
    throw new Error(
      "Supabase is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local " +
        "(see README.md, Step 3: Supabase setup)."
    );
  }
  return createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false },
  });
}

/**
 * Returns true if Supabase env vars are present. The API route uses this to
 * decide whether to persist results or just return them in-memory, so the
 * app still runs end-to-end before you've set Supabase up.
 */
export function isSupabaseConfigured(): boolean {
  return Boolean(supabaseUrl && supabaseServiceKey);
}
