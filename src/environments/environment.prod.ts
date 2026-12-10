import { supabaseConfig } from './supabase.config';

export const environment = {
  production: true,
  useHashRouting: false,
  supabase: supabaseConfig
};
