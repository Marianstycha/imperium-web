// Veřejná konfigurace IMPERIA — stejný backend kin jako Filmový kvíz
// (Lovable Cloud / Supabase projektu kin). Publishable/anon klíč je určený
// pro klientské aplikace; NIKDY sem nepatří service-role ani tajný klíč.
// Hráči nepotřebují žádný účet — veškerý přístup jde přes anonymní RPC
// funkce imperium_* (SECURITY DEFINER) v Supabase.
window.IMPERIUM_CONFIG = {
  SUPABASE_URL: "https://c--744cf569-aebf-4c1b-97ca-103a8d5ec523-prod.lovable.cloud",
  SUPABASE_ANON_KEY: "sb_publishable_szDTe2tRH1iceqZJ4dOdoQ_tAueJR9j"
};
