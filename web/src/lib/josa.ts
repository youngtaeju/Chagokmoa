// 이름 끝 글자 받침으로 이/가 고르기(i18n context). 한글이 아니거나 빈 이름이면 판단 불가.
// 서버 푸시 문구(push/text.rs 의 josa_suffix)와 같은 규칙.
export function josa(name: string): 'batchim' | 'unknown' | undefined {
  const code = name.charCodeAt(name.length - 1)
  if (!(code >= 0xac00 && code <= 0xd7a3)) return 'unknown'
  return (code - 0xac00) % 28 ? 'batchim' : undefined
}
