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
