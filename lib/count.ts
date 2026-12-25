const words = [
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
  'शून्य एक दोन तीन चार पाच सहा सात आठ नऊ दहा अकरा बारा तेरा चौदा पंधरा सोळा सतरा अठरा एकोणीस वीस',
  'शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस',
]
export function spokenNumber(text: string) {
  const token = text
    .trim()
    .toLowerCase()
    .replace(/[।.!]$/, '')
    .trim()
    .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 2406))
  if (/^\d{1,4}$/.test(token)) return String(Number(token))
  for (const line of words) {
    const n = line.split(' ').indexOf(token)
    if (n >= 0) return String(n)
  }
  return null
}
