type Key =
  | 'cgm-frame-since'
  | 'cgm-frame-memory-date'
  | 'cgm-frame-unseen'
  | 'cgm-frame-reload-date'
  | 'cgm-frame-reload-version'

// localStorage. 막혀 있으면 페이지가 떠 있는 동안만 메모리에 보관.
export class FrameStore {
  private readonly memory = new Map<Key, string>()

  get(key: Key): string | null {
    const held = this.memory.get(key)
    if (held !== undefined) return held
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  }

  // 새로 고침 뒤에도 남게 저장했으면 true.
  set(key: Key, value: string): boolean {
    try {
      localStorage.setItem(key, value)
      this.memory.delete(key)
      return true
    } catch {
      this.memory.set(key, value)
      return false
    }
  }

  remove(key: Key): void {
    this.memory.delete(key)
    try {
      localStorage.removeItem(key)
    } catch {
      // 저장소 접근 불가
    }
  }
}
