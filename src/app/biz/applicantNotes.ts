/** 지원자 메모(이슈 #1226): 지원서 하나에 기업만 보는 비공개 메모 1개. 접근 제어는 서버(RLS: 해당 지원서의 기업 본인만)가 지킨다. */
export const NOTE_MAX = 1000

export type NoteCheck = { ok: true; note: string } | { ok: false; reason: 'empty' | 'too_long' }
/** 저장 전 확인: 앞뒤 공백을 지우고 1~1000자만 허용한다(서버 제약과 같은 기준). */
export function checkNote(raw: string): NoteCheck {
  const note = raw.trim()
  if (!note) return { ok: false, reason: 'empty' }
  if (note.length > NOTE_MAX) return { ok: false, reason: 'too_long' }
  return { ok: true, note }
}

// 메모 읽기·저장·지우기는 회원·지원 블록의 데이터 모듈 한 곳(src/lib/applicationNotesStorage.ts, #1171). 앱 화면 import 경로는 그대로.
export { loadNotes, saveNote, deleteNote } from '../../lib/applicationNotesStorage'
