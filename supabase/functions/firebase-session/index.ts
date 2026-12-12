import { createFirebaseBridge } from './bridge.ts';

declare const Deno: {
  env: { get(key: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

// These values belong in the Edge Function secret store, never EXPO_PUBLIC_*.
Deno.serve(createFirebaseBridge({
  supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
  publicKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  firebaseProject: 'tradebase-5a52c',
  firebaseApiKey: Deno.env.get('FIREBASE_WEB_API_KEY') ?? '',
  allowedOrigins: (Deno.env.get('AUTH_ALLOWED_ORIGINS') ?? '').split(',').filter(Boolean),
  pilotAccountId: Deno.env.get('SYNC_PILOT_ACCOUNT_ID')?.trim().toLowerCase() || undefined,
}));
