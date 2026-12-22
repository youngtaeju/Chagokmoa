// 서버가 요청 하나에 받는 ID 상한.
const MAX_IDS = 500

// 상한씩 나눠 차례로 요청. 실패하면 멈추고 그 오류를 던짐.
// onSent: 성공한 ID 전부. 끝나거나 실패한 뒤 한 번, 하나도 없으면 호출 안 함.
export async function sendInChunks<T>(
  ids: string[],
  send: (chunk: string[]) => Promise<T>,
  onSent: (sent: string[]) => void,
): Promise<T[]> {
  const results: T[] = []
  try {
    for (let i = 0; i < ids.length; i += MAX_IDS)
      results.push(await send(ids.slice(i, i + MAX_IDS)))
  } finally {
    if (results.length > 0) onSent(ids.slice(0, results.length * MAX_IDS))
  }
  return results
}
