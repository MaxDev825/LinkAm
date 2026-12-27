/*
  LINKAM SUPABASE CONNECTION
*/
(() => {
  const SUPABASE_URL = "https://eztyvdirmjlbvscrgchz.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_HxYgNeF5tJtMsBquZftm0w_wkfd2zG1";

  const configured =
    SUPABASE_URL.startsWith("https://") &&
    !SUPABASE_URL.includes("PASTE_") &&
    SUPABASE_PUBLISHABLE_KEY &&
    !SUPABASE_PUBLISHABLE_KEY.includes("PASTE_");

  if (!window.supabase || typeof window.supabase.createClient !== "function") {
    console.error("Supabase library load error!");
    window.linkamSupabaseError = "The Form could not be loaded. Check your internet connection.";
    return;
  }

  if (!configured) {
    window.linkamSupabaseError = "Supabase Project URL and Publishable key in supabaseClient.js not added.";
    return;
  }

  window.linkamSupabase = window.supabase.createClient(
    SUPABASE_URL,
    SUPABASE_PUBLISHABLE_KEY
  );
})();
