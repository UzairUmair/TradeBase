import { createGateway } from './gateway.ts';

// Deno is supplied only by the Edge runtime; no app or filesystem credentials.
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Promise<Response>): void;
};

Deno.serve(createGateway({
  url: Deno.env.get('SUPABASE_URL') ?? '',
  publicKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  allowedOrigins: (Deno.env.get('ATTACHMENT_ALLOWED_ORIGINS') ?? '').split(',').filter(Boolean),
}));
