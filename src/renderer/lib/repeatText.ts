const MAX_REPEAT_LENGTH = 1_000_000

export function repeatText(text: string, count: string, selections = 1): string {
  if (!text.length) throw new Error('Enter a character or some text.')
  if (!/^\d+$/.test(count.trim())) throw new Error('Enter a positive whole number.')
  const times = Number(count)
  if (!Number.isSafeInteger(times) || times < 1) throw new Error('Enter a positive whole number.')
  if (times > MAX_REPEAT_LENGTH / text.length / selections) {
    throw new Error('The repeated text is too large. Use a smaller count.')
  }
  return text.repeat(times)
}
