const list = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);

export function loadConfig(env = process.env) {
  const missing = [];
  if (!env.DATABASE_URL) missing.push('DATABASE_URL');
  if (!env.SUPABASE_URL) missing.push('SUPABASE_URL');
  if (!env.SUPABASE_ANON_KEY) missing.push('SUPABASE_ANON_KEY');
  if (!env.SUPABASE_SERVICE_ROLE_KEY) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) return { config: null, missing };

  const vercelURL = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
  const baseURL = (env.IMPULSE_CLOUD_URL || vercelURL || 'http://localhost:8787').replace(/\/+$/, '');
  const production = env.VERCEL_ENV === 'production' || env.NODE_ENV === 'production';

  return {
    missing,
    config: {
      baseURL,
      production,
      databaseURL: env.DATABASE_URL,
      supabase: {
        url: env.SUPABASE_URL,
        anonKey: env.SUPABASE_ANON_KEY,
        serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      },
      openai: {
        apiKey: env.OPENAI_API_KEY || '',
        baseURL: (env.OPENAI_BASE_URL || 'https://api.openai.com').replace(/\/+$/, ''),
      },
      anthropic: {
        apiKey: env.ANTHROPIC_API_KEY || '',
        baseURL: (env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, ''),
      },
      adminEmails: list(env.ADMIN_EMAILS).map((e) => e.toLowerCase()),
      trustedOrigins: list(env.TRUSTED_ORIGINS),
      websiteURL: (env.IMPULSE_WEBSITE_URL || 'https://impulse-ide.vercel.app').replace(/\/+$/, ''),
    },
  };
}
