import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from 'astro:env/client'
import { createClient } from '@supabase/supabase-js'

// For use in the browser. The key is public: the database decides what each signed-in person may see and change.
export const db = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { auth: { flowType: 'pkce' } })

// Which ways to sign in are switched on in Supabase. The Google button appears by itself once Google is set up.
export const googleIsOn = async () => {
  const answer = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_PUBLISHABLE_KEY } }).catch(() => null)
  return answer?.ok ? Boolean((await answer.json()).external?.google) : false
}
