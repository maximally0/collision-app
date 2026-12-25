const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const tens = 'zero ten twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
const groups: [number, string][] = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1000, 'thousand'], [100, 'hundred']]
export function numberName(n: number): string {
  if (!Number.isSafeInteger(n) || n > 999_999_999_999_999) return String(n)
  if (n < 0) return 'minus ' + numberName(-n)
  if (n < 20) return small[n]
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + small[n % 10] : '')
  const [divisor, name] = groups.find(([d]) => n >= d)!
  return numberName(Math.floor(n / divisor)) + ' ' + name + (n % divisor ? ' ' + numberName(n % divisor) : '')
}
const short: Record<string, string> = {
  'mr.': 'mister', 'mrs.': 'missus', 'ms.': 'miz', 'dr.': 'doctor', 'prof.': 'professor',
  'sr.': 'senior', 'jr.': 'junior', 'e.g.': 'for example', 'i.e.': 'that is', 'etc.': 'et cetera',
  'vs.': 'versus', 'u.s.': 'U S', 'u.k.': 'U K', 'approx.': 'approximately', 'a.m.': 'A M', 'p.m.': 'P M',
}
const symbols: Record<string, string> = {
  '+':'plus', '−':'minus', '-':'minus', '=':'equals', '×':'times', '*':'times', '÷':'divided by',
  '/':'divided by', '^':'to the power of', '√':'square root of', '<':'less than', '>':'greater than',
  '≤':'less than or equal to', '≥':'greater than or equal to', 'π':'pi', '²':'squared', '³':'cubed', '&':'and',
}
function numeric(raw: string) {
  const [integer, fractional] = raw.replace(/,/g,'').split('.')
  const whole = /^0\d/.test(integer) || integer.length > 15 ? integer.split('').map(s => small[+s]).join(' ') : numberName(Number(integer))
  return whole + (fractional ? ' point ' + fractional.split('').map(s => small[+s]).join(' ') : '')
}
export const abbrev = (value:string) => Object.hasOwn(short, value.toLowerCase()) || /^(?:[A-Z]\.){1,5}$/.test(value)

export function speakText(value:string, language='en', dictionary:Record<string,string>={}) {
  const body = value.replace(/^[“"‘'([{]+/u,'').replace(/[”"’'()\]}]+$/u,'')
  const stem = body.replace(/[!?,.:;…]+$/u, '')
  const suffix = body.slice(stem.length)
  const key = stem.toLowerCase()
  if (key && Object.hasOwn(dictionary, key) && dictionary[key]) return dictionary[key] + suffix
  if (!/^(?:en|und)($|-)/i.test(language)) return value
  const lower = body.toLowerCase()
  if (Object.hasOwn(short,lower)) return short[lower]
  if (Object.hasOwn(symbols,stem)) return symbols[stem] + suffix
  if (/^(?:[a-z]\.){2,}$/i.test(body)) return body.replaceAll('.', ' ').trim()
  const money = stem.match(/^([-−+]?)([$£€]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%?)$/)
  if (money) {
    const [,sign,currency,whole,fraction,percent] = money
    const unit = ({'$':'dollar','£':'pound','€':'euro'} as Record<string,string>)[currency]
    return (sign ? symbols[sign] + ' ' : '') + numeric(whole+(fraction || '')) +
      (unit ? ' ' + unit + (Number(whole + (fraction || '')) === 1 ? '' : 's') : '') +
      (percent ? ' percent' : '') + suffix
  }
  if (stem.length <= 100 && /[\d²³=√]/.test(stem) && /[+−=×*÷/^√<>≤≥²³π]/.test(stem) &&
      /^[\dA-Za-z.+−=×*÷/^√<>≤≥²³π-]+$/.test(stem)) {
    return (stem.match(/\d+(?:\.\d+)?|[a-zA-Z]+|[^\s]/g)||[]).map(s=>symbols[s] ?? (/^\d/.test(s) ? numeric(s) : s)).join(' ') + suffix
  }
  return value
}
