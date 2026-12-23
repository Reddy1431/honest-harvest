// Signs test people in to a local Supabase, the way the website does it.
import { execFileSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const need = (name: string) => process.env[name] ?? (() => { throw new Error(`${name} is missing. See "Working on this computer" in docs/SETUP.md`) })()
export const url = need('API_URL')
const dbUrl = need('DB_URL')
if (![url, dbUrl].every((address) => ['127.0.0.1', 'localhost'].includes(new URL(address).hostname))) throw new Error('Refused: these tests run only on a local test database')

const options = { auth: { persistSession: false, autoRefreshToken: false } }
export const visitor = () => createClient(url, need('PUBLISHABLE_KEY'), options)
export const server = createClient(url, need('SECRET_KEY'), options)
export const sql = (text: string) => execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-qtAXc', text], { encoding: 'utf8' }).trim()

// The code an authenticator app would show now.
const code = (secret: string) => {
  const bits = [...secret].map((letter) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(letter).toString(2).padStart(5, '0')).join('')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
  const time = Buffer.alloc(8)
  time.writeBigInt64BE(BigInt(Math.floor(Date.now() / 30_000)))
  const hash = createHmac('sha1', key).update(time).digest()
  return String((hash.readUInt32BE(hash[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

export async function signIn(email: string): Promise<SupabaseClient> {
  const db = visitor()
  const { data, error } = await server.auth.admin.generateLink({ type: 'magiclink', email }) // the link that the email would hold
  if (error) throw error
  const entered = await db.auth.verifyOtp({ token_hash: data.properties.hashed_token, type: 'email' })
  if (entered.error) throw entered.error
  return db
}

export async function twoStep(db: SupabaseClient) {
  const { data, error } = await db.auth.mfa.enroll({ factorType: 'totp' })
  if (error) throw error
  const entered = await db.auth.mfa.challengeAndVerify({ factorId: data.id, code: code(data.totp.secret) })
  if (entered.error) throw entered.error
}

// Customers and stock for the order tests. The number keeps names unique when the tests run twice.
const run = Date.now()
export type Customer = { db: SupabaseClient; token: string; addressId: number; email: string }
export const customer = async (name: string): Promise<Customer> => {
  const email = `${name}-${run}@example.test`
  const db = await signIn(email)
  const { data, error } = await db.from('addresses').insert({ name, phone: '9000000000', line1: '1 Test Street', city: 'Guntur', state: 'Andhra Pradesh', pincode: '522001' }).select('id').single()
  if (error) throw error
  return { db, email, addressId: data.id, token: (await db.auth.getSession()).data.session!.access_token }
}
// A product with stock, made directly in the test database.
export const newPack = (name: string, packs: number, buyer: Customer, checker: Customer) => Number(sql(`do $$
  declare p bigint; s bigint; u bigint; b bigint; z bigint;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = '${checker.email}'))::text, true); -- the person who checks
    insert into public.products (category_id, name, slug, hsn_code, gst_percent) select id, '${name} ${run}', '${name}-${run}', '1508', 5 from public.categories where sort_order = 1 returning id into p;
    insert into public.quality_checks (kind, product_id, lab_name, lab_report, result) values ('lab', p, 'Test lab', 'x.pdf', 'passed');
    update public.products set status = 'live' where id = p;
    insert into public.pack_sizes (product_id, label, price_paise, mrp_paise, net_weight_g, packed_weight_g) values (p, '500 g', 10000, 12000, 500, 600) returning id into z;
    insert into public.suppliers (name, kind, mandal, district, state, visited_on) values ('${name} ${run}', 'farmer', 'x', 'x', 'x', current_date) returning id into s;
    insert into public.purchases (supplier_id, product_id, bought_by, bought_on, quantity_g, price_paise_per_kg) values (s, p, (select id from auth.users where email = '${buyer.email}'), current_date, 50000, 100) returning id into u;
    insert into public.batches (purchase_id, product_id, received_on, made_on, expires_on, received_g) values (u, p, current_date, current_date - 1, current_date + 90, 50000) returning id into b;
    insert into public.quality_checks (kind, product_id, batch_id, smell_ok, moisture_ok, dirt_ok, colour_ok, weight_ok, result) values ('batch', p, b, true, true, true, true, true, 'passed');
    insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (b, z, 'packed', ${packs});
  end $$; select max(id) from public.pack_sizes`))
