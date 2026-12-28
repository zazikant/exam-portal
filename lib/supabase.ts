import { createClient } from "@supabase/supabase-js";

/**
 * Server-side Supabase client.
 *
 * - Preferred: SUPABASE_SERVICE_ROLE_KEY (sb_secret_...) — bypasses RLS.
 * - Fallback (demo mode): NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY — the DB ships
 *   with permissive RLS policies so this also works. See README for hardening.
 */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ??
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
  "";

if (!url || !key) {
  console.error(
    "Missing Supabase env vars. Set NEXT_PUBLIC_SUPABASE_URL and either " +
      "SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY."
  );
}

export const supabase = createClient(
  url || "https://placeholder.supabase.co",
  key || "placeholder-anon-key",
  { auth: { persistSession: false } }
);
