export type Category = { id: number; name: string; we_buy: string }

export type Settings = { SUPABASE_URL?: string; SUPABASE_PUBLISHABLE_KEY?: string }

// Reads the categories with the public key, so the database's own access rules apply.
export async function getCategories(settings: Settings, fetcher: typeof fetch = fetch): Promise<Response> {
  const { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: key } = settings
  if (!url || !key) return problem('The database is not connected yet.')
  try {
    const answer = await fetcher(`${url}/rest/v1/categories?select=id,name,we_buy&order=sort_order`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(8000),
    })
    if (!answer.ok) throw new Error(`Supabase answered ${answer.status}`)
    return Response.json(await answer.json(), { headers: { 'cache-control': 'public, max-age=300' } })
  } catch (error) {
    console.error('Could not load categories:', error)
    return problem('The categories could not be loaded.')
  }
}

const problem = (message: string) => Response.json({ message }, { status: 503, headers: { 'cache-control': 'no-store' } })
