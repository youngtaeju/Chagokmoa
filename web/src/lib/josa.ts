// 이름 끝 글자 받침으로 이/가 고르기(i18n context). 한글이 아니면 판단 불가.
export function josa(name: string): 'batchim' | 'unknown' | undefined {
  const code = name.charCodeAt(name.length - 1)
  if (code < 0xac00 || code > 0xd7a3) return 'unknown'
  return (code - 0xac00) % 28 ? 'batchim' : undefined
}
