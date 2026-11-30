import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

import type { Database } from '@/backend/models/database.types';
import { env } from '@/backend/config/env';

type CookieStore = Awaited<ReturnType<typeof cookies>>;

/**
 * A Supabase client that acts as the caller, not as the deployment.
 *
 * `@supabase/ssr` builds a client around a cookie jar, which is exactly the
 * thing a native client does not have. This factory is the other half of the
 * identity seam: the access token the request carried becomes the
 * `Authorization` header every PostgREST call uses, so RLS authorizes the
 * token's user. The key stays the publishable one — escalating to the service
 * role here would make the token decorative.
 *
 * It lives apart from `config/supabase` because `next/headers` is a request
 * module: the durable turn worker imports the admin client and must never pull
 * a request-only import into its bundle (the build script guards this).
 */
export async function createServerSupabaseClient(cookieStore?: CookieStore) {
  const store = cookieStore ?? (await cookies());

  return createServerClient<Database>(env.supabaseUrl ?? '', env.supabasePublishableKey ?? '', {
    cookies: {
      getAll() {
        return store.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // The `setAll` method was called from a Server Component.
          // This can be ignored if you have middleware refreshing user sessions.
        }
      },
    },
  });
}
