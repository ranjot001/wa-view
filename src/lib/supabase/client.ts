"use client";

import { createBrowserClient } from "@supabase/ssr";
import { env } from "@/lib/env";

// Browser-side Supabase client. Reads the public env at call time.
// Realtime heartbeats run in a Web Worker so phones throttling background tabs don't
// silently kill the live connection.
export function createClient() {
  return createBrowserClient(env.supabaseUrl(), env.supabaseAnonKey(), {
    realtime: { worker: true, heartbeatIntervalMs: 15000 },
  });
}
