// Money is stored in paise and weight in grams, as whole numbers.
// These read what a person types, without decimal arithmetic, and show it again.
const parse = (text: string, digits: number) => {
  const match = /^(\d{1,9})(?:\.(\d+))?$/.exec(text.replaceAll(',', '').trim())
  if (!match || (match[2] ?? '').length > digits) return null
  return Number(match[1] + (match[2] ?? '').padEnd(digits, '0'))
}
export const toPaise = (rupees: string) => parse(rupees, 2)
export const toGrams = (kilos: string) => parse(kilos, 3)

const plain = (amount: number, digits: number) => {
  const text = String(amount).padStart(digits + 1, '0')
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`.replace(/\.?0+$/, '')
}
export const fromPaise = (paise: number) => plain(paise, 2)
export const fromGrams = (grams: number) => plain(grams, 3)

export const showRupees = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise % 100 ? 2 : 0 }).format(paise / 100)
export const showKilos = (grams: number) => `${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 3 }).format(grams / 1000)} kg`

// Dates follow Indian time, the same as in the database.
export const today = (addDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(Date.now() + addDays * 86_400_000)
export const showDate = (date: string) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(date))
