// Turns an error from Supabase into a sentence that says what to do.
export type DbError = { code?: string | null; message: string; details?: string | null }

const limits: Record<string, string> = {
  batch_pass_needs_all_checks: 'All five checks must be "Yes" before a batch can pass.',
  bad_result_needs_reason: 'Enter a reason.',
  lab_check_needs_report: 'Add the name of the lab and its report.',
  packed_and_wasted_within_received: 'Packed and wasted together cannot be more than what we received.',
  expiry_after_making: 'The expiry date must be after the making date.',
  price_not_above_mrp: 'The price cannot be higher than the MRP.',
  packed_not_below_net: 'The packed weight cannot be less than the net weight.',
  movement_needs_reason: 'Enter a reason.',
  pincode_starts: 'Enter the first digits of the pincodes, with commas between them. For example 50, 51, 52, 53.',
  pack_stock_available_check: 'There are not that many packs in stock.',
}

export function explain(error: unknown): string {
  const { code, message } = error as DbError
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(message)) {
    return 'No connection. What you entered is kept on this phone. Try again when you have signal.'
  }
  if (code === 'P0001' || code === 'PT409') return `${message}.` // written by our own database rules
  if (code === '42501' || code === 'PGRST116') return 'Your role does not allow this.'
  if (code === '23505') return 'This name is already used. Choose another one.'
  if (code === '23514') return Object.entries(limits).find(([name]) => message.includes(name))?.[1] ?? 'One of the values is not allowed. Check the form.'
  if (code === 'PGRST301' || code === 'PGRST303') return 'You have been signed out. Sign in again.'
  if (/mime type|exceeded the maximum/i.test(message)) return 'This file cannot be used. Choose a photo, or a PDF smaller than 5 MB.'
  console.error(error)
  return 'Something went wrong. Try again, and tell the owner if it keeps happening.'
}
