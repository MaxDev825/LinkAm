// LinkAm delivery partner authentication
// Business-name/password authentication is implemented through this server-side
// function. The Supabase service-role key must NEVER be placed in browser code.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

const normalizeName = (value: string) =>
  value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);

  try {
    const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
    const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY");
    if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !ANON_KEY) {
      return json({ error: "The partner authentication service is not configured." }, 500);
    }

    const body = await req.json();
    const action = String(body?.action || "");
    const businessName = String(body?.businessName || "").trim();
    const password = String(body?.password || "");
    const normalized = normalizeName(businessName);

    if (!["signup", "signin"].includes(action)) return json({ error: "Unsupported authentication action." }, 400);
    if (businessName.length < 2 || businessName.length > 120) return json({ error: "Enter a valid registered business name." }, 400);
    if (password.length < 1 || password.length > 128) return json({ error: "Enter your password." }, 400);
    if (action === "signup" && password.length < 10) return json({ error: "Choose a password with at least 10 characters." }, 400);

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const publicClient = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    let authEmail: string;

    if (action === "signup") {
      const { data: existing, error: lookupError } = await admin
        .from("delivery_partner_accounts")
        .select("user_id")
        .eq("normalized_business_name", normalized)
        .maybeSingle();
      if (lookupError) return json({ error: "Could not verify the business name. Please try again." }, 500);
      if (existing) return json({ error: "An account already exists with this business name. Please sign in instead." }, 409);

      // Protect legacy email-based partner applications from being duplicated
      // by a new business-name account. Existing accounts need a controlled
      // migration path rather than an unverified claim based only on a name.
      const { data: legacyApplications, error: legacyLookupError } = await admin
        .from("delivery_partner_applications")
        .select("id")
        .ilike("business_name", businessName)
        .limit(1);
      if (legacyLookupError) {
        return json({ error: "Could not check existing partner applications. Please try again." }, 500);
      }
      if (legacyApplications && legacyApplications.length > 0) {
        return json({
          error: "A LinkAm partner application already exists for this business name. To protect its approval history, the existing account must be migrated by the LinkAm administrator before a new account can be created."
        }, 409);
      }

      const alias = `partner-${crypto.randomUUID()}@accounts.linkam.invalid`;
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: alias,
        password,
        email_confirm: true,
        user_metadata: { business_name: businessName, account_type: "delivery_partner" },
      });
      if (createError || !created.user) {
        return json({ error: createError?.message || "Could not create the account." }, 400);
      }

      const { error: insertError } = await admin.from("delivery_partner_accounts").insert({
        user_id: created.user.id,
        business_name: businessName,
        normalized_business_name: normalized,
        auth_email: alias,
      });
      if (insertError) {
        await admin.auth.admin.deleteUser(created.user.id);
        if (insertError.code === "23505") {
          return json({ error: "An account already exists with this business name. Please sign in instead." }, 409);
        }
        return json({ error: "The account could not be completed. Please try again." }, 500);
      }
      authEmail = alias;
    } else {
      const { data: account, error: lookupError } = await admin
        .from("delivery_partner_accounts")
        .select("auth_email")
        .eq("normalized_business_name", normalized)
        .maybeSingle();
      if (lookupError || !account?.auth_email) {
        return json({ error: "Business name or password is incorrect." }, 401);
      }
      authEmail = account.auth_email;
    }

    const { data: signedIn, error: signInError } = await publicClient.auth.signInWithPassword({
      email: authEmail,
      password,
    });
    if (signInError || !signedIn.session) {
      return json({ error: action === "signin" ? "Business name or password is incorrect." : "Your account was created, but sign-in could not be completed. Please sign in." }, 401);
    }

    return json({
      session: {
        access_token: signedIn.session.access_token,
        refresh_token: signedIn.session.refresh_token,
      },
    });
  } catch (_error) {
    return json({ error: "The authentication request could not be completed. Please try again." }, 500);
  }
});
