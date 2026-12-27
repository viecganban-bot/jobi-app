"""Zalo Web 채용 그룹 자동 수집 — 수집용 컴퓨터(VPS, 베트남 IP)에서 돈다(대표 2026-12-20 "자동으로, 클라우드로, 로그인은 한 번").

로그인 상태는 실행 사이 유지되는 브라우저 폴더(ZALO_PROFILE_DIR, 기본 ~/jobi-crawler-state/zalo/profile)에 남는다.
  python crawl_zalo.py --login            QR 화면을 ZALO_QR_DIR(기본 /tmp/zalo-qr)/qr.png로 계속 찍고 로그인되면 끝(최대 --wait초)
  python crawl_zalo.py --probe            로그인 여부·채용 그룹 후보 수와 방마다 글 줄 구조(글/사진·시각·보낸 사람 기호)만 찍는다(글 원문·이름 없음)
  python crawl_zalo.py --dry-run          채용 그룹을 열어 새 글을 받는 곳에 저장 없는 시험으로 보낸다
  python crawl_zalo.py --save 5           새 글 최대 5건을 받는 곳(api/intake)에 보낸다 — 판정·저장·공개는 받는 곳이 한다
그룹은 --group(여러 번 가능)으로 정하거나, 비우면 왼쪽 대화 목록에서 채용 낱말이 든 대화 이름을 찾아 연다(제목이 그 이름과 같을 때만 읽음).
로그·파일에 대화 원문·전화번호·주소를 남기지 않는다(본 글 기록은 글 식별 해시만).
"""
import argparse
import hashlib
import json
import os
import re
import time
import unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright, Error
import crawl_facebook as social
import intake_manual
import intake_send
import seen_state

ZALO = "https://chat.zalo.me/"
LOGIN = "https://id.zalo.me/account?continue=https%3A%2F%2Fchat.zalo.me%2F"  # QR 로그인 화면(대화 화면은 로그인이 없으면 '로그인 중'에서 멈출 수 있음)
UA = ("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/124.0.0.0 Safari/537.36")
# 수집 대상 = HIỆP HỘI NHÂN SỰ의 ⚡ 채용 방 5곳: 이름이 ⚡로 시작하거나 JOB·SHARE CV로 시작하는 방(대표 2026-12-20 —
# SHARE CV 방에도 실제 채용 공고가 올라오므로 포함. 이력서 글과 채용 공고 구분은 기존 판정(early_verdict·받는 곳)이 한다).
# ⚡가 그림 이모지로 들어가 글자에 없을 때도 JOB·SHARE CV 머리로 찾는다. 그 밖의 대화(개인·게임·다른 그룹)는 열지 않는다.
ROOM = re.compile(r"^\s*⚡|^[^0-9A-Za-zÀ-ỹ]*(JOB|SHARE\s*CV)\b", re.I)


def job_room(name: str) -> bool:
    return bool(ROOM.search(name))


MAX_GROUPS = 10


def state_dir() -> Path:
    return Path(os.path.expanduser(os.getenv("ZALO_STATE_DIR", f"{seen_state.STATE_DIR}/zalo")))


def profile_dir() -> Path:
    return Path(os.path.expanduser(os.getenv("ZALO_PROFILE_DIR", str(state_dir() / "profile"))))


# 포스터 칸(.img-center-box)의 그림(img.zimg-el)은 화면에 보일 때 불러온다 — 아직 없는 칸만 차례로 화면에 올린다(누르기·입력 없음).
LOAD_PHOTOS_JS = r"""async () => {
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const ready = box => [...box.querySelectorAll('img.zimg-el')].some(i => i.complete && i.naturalWidth)
  const pane = document.querySelector('#messageView')
  const boxes = pane ? [...pane.querySelectorAll('.chat-item .img-center-box')].slice(-60).reverse() : []
  const end = Date.now() + 40000
  let loaded = 0
  for (const box of boxes) {
    if (!ready(box) && Date.now() < end) {
      box.scrollIntoView({block: 'center'})
      for (let i = 0; i < 10 && !ready(box); i++) await wait(200)
    }
    if (ready(box)) loaded++
  }
  return [loaded, boxes.length]
}"""


def read_group(page, group):
    if urlsplit(page.url).netloc != "chat.zalo.me" or not page.url.startswith("https://"):
        raise ValueError("wrong_origin")
    # 한 번에 제목과 메시지를 읽어 대화 전환 중 다른 창의 글이 섞이지 않게 한다.
    rows = page.evaluate(r"""group => {
      const visible = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden'
      const titles = [...document.querySelectorAll('#header-title, #chatViewContainer .header-title, .header-title .truncate, #chatView .title-name')].filter(visible)
      const normalize = text => text.replace(/\u00a0/g, ' ').trim()
      const panes = [...document.querySelectorAll('#messageView')].filter(visible)
      if (!titles.length || titles.some(t => normalize(t.innerText) !== normalize(group)) || panes.length !== 1) return null
      const items = [...panes[0].querySelectorAll('.chat-item')].filter(visible).slice(-100)
      // 글 번호: 글 줄에 없으면 안쪽 칸의 번호(긴 숫자)를 쓴다. 여러 글에 똑같이 나오는 값(보낸 사람 번호 등)은 글 번호가 아니다
      const inner = items.map(row => [...row.querySelectorAll('[id], [data-qid], [data-message-id], [data-msg-id]')]
        .flatMap(e => [e.dataset.messageId, e.dataset.msgId, e.dataset.qid, e.id]).filter(v => /\d{10}/.test(v || '')))
      const count = {}
      for (const ids of inner) for (const v of new Set(ids)) count[v] = (count[v] || 0) + 1
      // 글 줄에는 시:분만 있고 날짜는 글 사이 구분 줄("Hôm nay"·"24/12/2026")에 있다 — 화면 순서대로 바로 앞 구분 줄을 그 글의 날짜로 읽는다
      const DAY = /^(?:\d{1,2}:\d{2},?\s+)?(hôm nay|hôm qua|today|yesterday|(?:(?:thứ|chủ|t\d|cn)[^/]{0,14}[\s,])?\d{1,2}\/\d{1,2}(?:\/\d{4})?)(?:,?\s+\d{1,2}:\d{2})?$/i
      const days = new Map()
      let day = ''
      for (const e of panes[0].querySelectorAll('*')) {
        if (e.matches('.chat-item')) { days.set(e, day); continue }
        const label = !e.children.length && !e.closest('.chat-message, .text-message, .text, .quote, .reply-message') && DAY.exec(normalize(e.textContent))
        if (!label) continue
        day = label[1]
        if (e.closest('.chat-item')) days.set(e.closest('.chat-item'), day)
      }
      return items.map((row, n) => {
        // 채용 방 글은 대부분 사진 묶음(album)+설명 글(.text)이다(2026-12-23 실행 51227713675 — 글 칸 0·사진 묶음 12)
        // 전화번호·이메일은 글 칸(.text) 밖의 링크 조각으로 그려진다 — 글 칸만 모으면 "Zalo:"에서 끊긴다(2026-12-23 실행 51384566739, 4건 연락처 없음).
        // 글 칸과 나란한 링크, 그리고 번호·메일이 적힌 링크를 화면 순서대로 함께 읽는다.
        const TEXT = '.text-message, .text-message__content, .chat-message .text', LINK = 'a, [class*="phone"], [class*="mail"]'
        const contact = s => /(?:\+?84|0)(?:[\s.-]?\d){8,10}|[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(s)
        const top = [...row.querySelectorAll(TEXT + ', ' + LINK)].filter(t => visible(t) && !t.closest('.quote, .reply-message'))
          .filter(t => t.matches(TEXT) ? !t.parentElement.closest('.text-message, .text')
            : !t.closest(TEXT) && !t.parentElement.closest(LINK) && ([...t.parentElement.children].some(c => c.matches(TEXT)) || contact(t.innerText)))
        let text = '', linked = false
        top.forEach((t, i) => {
          const part = t.innerText, prev = top[i - 1]
          if (!t.matches(TEXT) && contact(part)) linked = true
          const inline = prev && (prev.parentElement === t.parentElement) && !(prev.matches(TEXT) && t.matches(TEXT))
          text = !prev ? part : inline ? text + (/\s$/.test(text) || /^\s/.test(part) ? '' : ' ') + part : text.trimEnd() + '\n' + part.trim()
        })
        text = text.trim()
        // 진단: 연락 이름표에서 끊긴 글이면 번호가 있는 칸의 태그·class 이름만(내용 없음)
        const cut = !/[:：]\s*$/.test(text) ? null : [...row.querySelectorAll('*')].filter(e => !e.children.length && contact(e.textContent)).slice(0, 3)
          .map(e => [e, e.parentElement, e.parentElement?.parentElement].map(x => x ? x.tagName + '.' + [...x.classList].join('.') : '').join(' < '))
        return {id: row.dataset.messageId || row.id || inner[n].find(v => count[v] === 1) || '', text, linked, cut,
          day: days.get(row) || '',
          images: [...row.querySelectorAll('img.zimg-el, .image-message img, img.message-image, .album__item img, .card--group-photo img')]
            .filter(t => visible(t) && !t.closest('.image-box__preview-thumb') && !t.closest('.quote, .reply-message')).map(i => i.src)}
      })
    }""", group)
    if rows is None:
        raise ValueError("group_or_layout_mismatch")
    if not any(row["text"] or row["images"] for row in rows):
        # 진단(2026-12-23 실행 51224772449 — 5곳 모두 읽을 글 없음): 개수만 기록(내용 없음)
        counts = page.evaluate(r"""() => ({panes: document.querySelectorAll('#messageView').length,
          items: document.querySelectorAll('#messageView .chat-item').length,
          texts: document.querySelectorAll('#messageView .text-message, #messageView .text-message__content').length,
          imgs: document.querySelectorAll('#messageView img').length,
          // 메시지 안 요소의 class 이름 빈도(이름만, 내용 없음) — 글·사진 칸 이름을 찾기 위함
          classes: Object.entries([...document.querySelectorAll('#messageView .chat-item *')].reduce((m, e) => {
            for (const c of e.classList) m[c] = (m[c] || 0) + 1; return m }, {})).sort((a, b) => b[1] - a[1]).slice(0, 45).map(x => x[0] + ':' + x[1]).join(' ')})""")
        raise ValueError(f"no_readable_messages 글줄 {len(rows or [])}·사진줄 {sum(1 for r in rows or [] if r['images'])} · 화면 {counts}")
    return rows


# 확인(probe) 전용: 사진과 글을 따로 올린 한 사람의 공고를 짐작 없이 가려낼 수 있는지 — 보낸 사람·시각 칸이 화면에 있는지만 본다(대표 2026-12-24).
# 이름·번호·글은 돌려주지 않는다: 값은 방 안에서만 통하는 기호(A·B…)로 바꾸고, 시각과 칸 이름만 남긴다.
SHAPE_JS = r"""() => {
  const letters = {}, mark = (kind, value) => {
    const m = letters[kind] = letters[kind] || new Map()
    if (!m.has(value)) m.set(value, m.size)
    const n = m.get(value); return n < 26 ? String.fromCharCode(65 + n) : 'Z' + n
  }
  const pane = document.querySelector('#messageView')
  const rows = pane ? [...pane.querySelectorAll('.chat-item')].filter(e => e.getClientRects().length).slice(-40) : []
  return rows.map(row => {
    const who = {}
    for (const e of [row, ...row.querySelectorAll('*')]) {
      if (e.closest('.quote, .reply-message')) continue
      for (const v of [e.id, e.dataset.qid, e.dataset.id]) {
        const m = /^(\D*)(\d{6,})(\D*)/.exec(v || '')
        if (m) who['#' + m[1].slice(0, 24)] = mark('#' + m[1], m[2])
      }
      const cls = [...e.classList].find(c => /sender|author|avatar|ava-|user-?name|display-?name|card-name|message-name/i.test(c))
      if (!cls) continue
      const pic = e.matches('img') ? e.src : e.querySelector('img')?.src || getComputedStyle(e).backgroundImage
      const value = e.innerText?.trim() || (pic && pic !== 'none' ? pic : '')
      if (value) who['.' + cls] = mark(cls, value)
    }
    const time = [...row.querySelectorAll('*')].filter(e => !e.children.length && /^\s*\d{1,2}:\d{2}\s*$/.test(e.textContent)).map(e => e.textContent.trim())[0] || ''
    return {text: [...row.querySelectorAll('.text')].some(e => e.innerText.trim()), photos: row.querySelectorAll('.img-center-box').length, time, who,
      cls: [...row.classList].filter(c => c !== 'chat-item').slice(0, 6).join('.')}
  })
}"""


# 글 밖(날짜 구분 줄 등) 칸의 이름과 글자 모양만 — 글자는 a, 숫자는 #으로 바꿔 내용을 남기지 않는다.
OUTSIDE_JS = r"""() => [...new Set([...document.querySelectorAll('#messageView *')]
  .filter(e => !e.children.length && !e.closest('.chat-message') && e.textContent.trim() && e.textContent.trim().length <= 24)
  .map(e => (e.className || e.parentElement.className || e.tagName) + '=' + e.textContent.trim().replace(/\p{L}/gu, 'a').replace(/\d/g, '#')))].slice(0, 12)"""


# 보낸 사람 이름에 회사 단서가 얼마나 있는지 세는 용도(대표 2026-12-26 질문). 이름은 메모리에서만 세고 어디에도 찍거나 저장하지 않는다.
SENDERS_JS = r"""() => [...new Set([...document.querySelectorAll('#messageView .chat-item .message-sender-name-content')]
  .filter(e => !e.closest('.quote, .reply-message')).map(e => e.textContent.trim()).filter(Boolean))]"""
COMPANY_WORD = re.compile(r"(?<!\w)(cty|công ty|cong ty|company|corp|group|co\.?,? ?ltd|tnhh|vina|vietnam|việt nam|electronics?|technology|tech|kcn)(?!\w)|公司|集团|电子|科技|厂", re.I)
HR_WORD = re.compile(r"(?<!\w)(hr|tuyển dụng|tuyen dung|nhân sự|nhan su|việc làm|viec lam|cung ứng|recruit\w*|headhunt\w*)(?!\w)|招聘|人事|人力", re.I)
VIET_SYLLABLE = re.compile(r"(ngh|ng|nh|ch|gh|gi|kh|ph|qu|th|tr|[bcdghklmnpqrstvx])?[aeiouy]{1,3}(ch|ng|nh|[cmnpt])?")


def sender_kinds(names) -> dict:
    """보낸 사람 이름 → 종류별 사람 수. 이름 자체는 돌려주지 않는다."""
    out = {"보낸 사람": 0, "회사 낱말": 0, "채용·인력 낱말만": 0, "베트남 이름이 아닌 낱말": 0, "한자만": 0, "사람 이름뿐": 0}
    for name in {re.sub(r"\s+", " ", n).strip().lower() for n in names if n.strip()}:
        out["보낸 사람"] += 1
        plain = unicodedata.normalize("NFD", name.replace("đ", "d"))
        words = re.findall(r"[a-z]{4,}", "".join(c for c in plain if not unicodedata.combining(c)))
        kind = ("회사 낱말" if COMPANY_WORD.search(name) else "채용·인력 낱말만" if HR_WORD.search(name)
                else "베트남 이름이 아닌 낱말" if any(not VIET_SYLLABLE.fullmatch(w) for w in words)
                else "한자만" if re.search(r"[\u4e00-\u9fff]", name) and not re.search(r"[a-z]", plain) else "사람 이름뿐")
        out[kind] += 1
    return out


def shape(page, name: str) -> None:
    """방 하나의 글 줄마다 '글/사진 · 시각 · 보낸 사람 기호'를 찍는다(내용·이름 없음, 보내기·저장 없음)."""
    rows = page.evaluate(SHAPE_JS)
    print(f"[구조] {name}: 글 줄 {len(rows)}개")
    for n, r in enumerate(rows, 1):
        kind = "+".join(([f"사진{r['photos']}"] if r["photos"] else []) + (["글"] if r["text"] else [])) or "그 밖"
        print(f"[구조] {n} · {kind} · {r['time'] or '시각 없음'} · {json.dumps(r['who'], ensure_ascii=False)} · {r['cls']}")


def _hash(*parts) -> str:
    return hashlib.sha256("\0".join(parts).encode()).hexdigest()


# 포스터 칸의 사진은 받을 수 있는 https 주소가 없다(blob: — 2026-12-23 실행 51233189610). 화면에 이미 그려진 그림을 JPEG로 떠서 글과 함께 보낸다.
# 받는 곳(Vercel)의 요청 크기 상한 4.5MB 안에 들게 긴 변 1600px·장당 PHOTO_CHARS·글당 PHOTO_LIMIT장(받는 곳 IMAGE_LIMIT와 같음)까지만.
PHOTO_LIMIT = 5
PHOTO_CHARS = 700_000
PHOTO_JS = r"""async ([src, max]) => {
  const img = [...document.querySelectorAll('#messageView img')].find(i => i.src === src)
  if (!img) return ''
  if (!img.complete) await Promise.race([img.decode().catch(() => {}), new Promise(r => setTimeout(r, 5000))])
  const w = img.naturalWidth, h = img.naturalHeight
  if (Math.min(w, h) < 200) return ''   // 아이콘·깨진 그림
  const k = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement('canvas')
  c.width = Math.round(w * k); c.height = Math.round(h * k)
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height)
  for (const q of [0.88, 0.75, 0.6, 0.45]) { const out = c.toDataURL('image/jpeg', q); if (out.length <= max) return out }
  return ''
}"""


def photo_of(page, src: str) -> str:
    """화면 속 사진 하나를 data:image/jpeg 글자로. 못 뜨면 빈 글자."""
    try:
        out = page.evaluate(PHOTO_JS, [src, PHOTO_CHARS])
    except Error:
        return ""
    return out if isinstance(out, str) and out.startswith("data:image/jpeg;base64,") else ""


def _photos(srcs, photo) -> list[str]:
    out = []
    for src in dict.fromkeys(srcs):
        url = urlsplit(src)
        if url.scheme == "https" and url.netloc.endswith(".zadn.vn") and not url.username:
            out.append(src)
        elif url.scheme == "blob" and photo:
            out.append(photo(src))
    return [x for x in out if x][:PHOTO_LIMIT]


def posted_day(label: str, today: date | None = None) -> str:
    """글 사이 날짜 구분 줄 → 원문 게시일(베트남 날짜 'YYYY-MM-DD'). 모르는 표시·미래 날짜는 빈 글자(날짜를 지어내지 않는다)."""
    today = today or datetime.now(timezone(timedelta(hours=7))).date()
    word = (label or "").strip().lower()
    if word in ("hôm nay", "today"):
        return today.isoformat()
    if word in ("hôm qua", "yesterday"):
        return (today - timedelta(days=1)).isoformat()
    m = re.search(r"(\d{1,2})/(\d{1,2})(?:/(\d{4}))?$", word)
    if not m:
        return ""
    try:
        day = date(int(m[3] or today.year), int(m[2]), int(m[1]))
        if not m[3] and day > today:  # 연도 없는 날짜는 지난 날짜다(1월에 본 "31/12"는 작년)
            day = day.replace(year=today.year - 1)
    except ValueError:
        return ""
    return day.isoformat() if day <= today else ""


def jobs(rows, group, known=(), photo=None):
    """화면에서 읽은 글 줄 → 받는 곳에 보낼 공고 묶음. known = 이미 본 글(사진을 뜨지 않고 건너뜀), photo = 주소 없는 사진을 뜨는 함수."""
    seen, skipped = set(), {}

    def skip(why):
        skipped[why] = skipped.get(why, 0) + 1

    for row in reversed(rows):
        text = row["text"]
        # 사진만 있는 글은 여기서 구인 글인지 알 수 없다 — 받는 곳이 사진 글자를 읽고 판정한다(대표 2026-12-23)
        verdict = None if not text and row["images"] else social.early_verdict(text, not social.is_truncated_post(text))
        if verdict:
            skip(verdict[0])
            continue
        # 글 번호를 못 찾은 글은 글자(사진만 있으면 뜬 사진)로 가른다 — 말없이 빠지지 않게
        images = None
        key = row["id"] or (_hash(text) if text else "")
        if not key:
            images = _photos(row["images"], photo)
            key = _hash(*images) if images else ""
        if not key:
            skip("사진 못 뜸")
            continue
        if key in seen:
            continue
        source_id = _hash(group, key)
        # 번호·메일을 링크 조각에서 읽은 글은 본 글 표시를 따로 한다 — 연락처가 빠진 채 보냈던 글을 온전한 글로 한 번 다시 보낸다
        mark = _hash(source_id, "linked") if row.get("linked") else source_id
        if mark in known:
            seen.add(key)
            continue
        images = _photos(row["images"], photo) if images is None else images
        if not text and not images:
            skip("사진 못 뜸")  # 본 글로 기록하지 않는다 — 다음 실행에서 다시 만난다
            continue
        seen.add(key)
        job = intake_manual.build_job(text, images=images, source="zalo", posted=posted_day(row["day"]))
        job["source_id"] = source_id
        job["_seen"] = mark  # 이 컴퓨터의 본 글 표시(밑줄 칸이라 받는 곳에 보내지 않음)
        # 글 하나 = 원문 글 주소 하나(DB 출처 규칙 R3·같은 공고 판정의 원본 식별자). 대화·글 이름은 해시만 — 원문·전화번호 없음. 화면에 내지 않는다.
        job["source_url"] = f"{ZALO}?zg={_hash(group)[:16]}&zm={job['source_id'][:16]}"
        yield job
        if len(seen) >= 20:
            break
    print(f"{group}: 글 {len(rows)}개 · 글자 있는 글 {sum(1 for r in rows if r['text'])}개 · 사진 있는 글 {sum(1 for r in rows if r['images'])}개 · 글 번호 없는 글 {sum(1 for r in rows if not r['id'])}개 · 건너뜀 {json.dumps(skipped, ensure_ascii=False)}")
    cut = [r["cut"] for r in rows if r.get("cut") is not None]
    if cut:  # 태그·class 이름만(내용 없음)
        print(f"{group}: 연락 이름표에서 끊긴 글 {len(cut)}개 · 번호가 있는 칸 {json.dumps(sorted({c for x in cut for c in x})[:5])}")


def invite_url(value):
    if not re.fullmatch(r"https://zalo[.]me/g/[A-Za-z0-9_-]+/?", value):
        raise argparse.ArgumentTypeError("https://zalo.me/g/ 형식의 그룹 초대 링크가 필요합니다")
    return value


def logged_in(page) -> bool:
    """대화 검색 칸 또는 대화 목록 탭(Tất cả·Chưa đọc)이 보이면 로그인된 화면(QR 화면에는 없음).
    2026-12-22: 로그인된 화면인데 검색 칸이 입력칸이 아니라 글자로만 보여 '로그인 없음'으로 잘못 판정(실행 51209867111)."""
    return bool(page.evaluate(r"""() => [...document.querySelectorAll('input')].some(i =>
      i.getClientRects().length && /tìm kiếm|search/i.test(i.placeholder || ''))
      || /(^|\n)\s*(Tất cả|All)\s*\n[\s\S]{0,40}(Chưa đọc|Unread)/.test(document.body ? document.body.innerText : '')"""))


def group_names(page) -> list[str]:
    """왼쪽 대화 목록(화면 왼쪽 460px 안)에서 채용 공고 방 이름(job_room) — 이름 안에 그림 이모지(⚡)가 끼어 있어도 이름 칸 전체 글자로 본다.
    같은 글자를 가진 안쪽 칸이 있으면 가장 안쪽 칸만. 열어서 제목이 같을 때만 읽으므로 미리 보기 글이 섞여도 안전하다."""
    names = page.evaluate(r"""() => {
      const out = []
      for (const e of document.querySelectorAll('div, span')) {
        if (!e.getClientRects().length || e.querySelectorAll('*').length > 4) continue
        const r = e.getBoundingClientRect(), t = (e.innerText || '').replace(/\u00a0/g, ' ').trim()
        if (r.left < 460 && r.top > 60 && t.length >= 3 && t.length <= 90 && !t.includes('\n') && !out.includes(t)) out.push(t)
      }
      return out
    }""")
    return [n for n in names if job_room(n)][:MAX_GROUPS]


def search(page, query: str) -> bool:
    """왼쪽 검색 칸에 글자를 넣어 대화를 찾는다. 웹 대화 목록에는 이 브라우저에 동기화된 대화만 보여
    ⚡ 채용 방이 목록에서 빠질 수 있다(2026-12-22 실행 51211136829 — 로그인됐는데 채용 그룹 후보 0개)."""
    try:
        box = page.get_by_placeholder(re.compile("Tìm kiếm|Search", re.I)).first
        if not box.count():
            box = page.get_by_text(re.compile(r"^\s*(Tìm kiếm|Search)\s*$", re.I)).first
        box.click(timeout=5000)
        page.keyboard.press("Control+A")
        page.keyboard.type(query, delay=60)
        page.wait_for_timeout(3500)
        return True
    except Error:
        return False


def clear_search(page) -> None:
    page.keyboard.press("Escape")
    page.wait_for_timeout(1000)


def find_groups(page) -> list[str]:
    """목록에 채용 방이 없으면 검색(JOB·SHARE CV·⚡)으로 찾는다."""
    names = group_names(page)
    if names:
        return names
    found: list[str] = []
    for q in ("JOB", "SHARE CV", "⚡"):
        if search(page, q):
            found += [n for n in group_names(page) if n not in found]
        clear_search(page)
    return found


def open_group(page, name: str) -> bool:
    """대화 목록에서 이름이 정확히 같은 조각을 누르고 제목이 바뀔 때까지 기다린다. 목록에 없으면 검색해서 누른다."""
    if click_name(page, name):
        return True
    # 이름 전체(⚡ 그림 글자 포함)를 입력하면 검색이 안 될 수 있어 글자·숫자 부분 앞쪽만 넣는다
    query = re.sub(r"^[^0-9A-Za-zÀ-ỹ]+", "", name)[:20].strip() or name
    if search(page, query) and click_name(page, name):
        return True
    clear_search(page)
    return False


def click_name(page, name: str) -> bool:
    clicked = page.evaluate(r"""name => {
      const hits = [...document.querySelectorAll('div, span')].filter(e => {
        if (!e.getClientRects().length) return false
        const r = e.getBoundingClientRect(), t = (e.innerText || '').replace(/\u00a0/g, ' ').trim()
        return r.left < 460 && r.top > 60 && t === name
      })
      const inner = hits.find(e => !hits.some(o => o !== e && e.contains(o)))  // 가장 안쪽 칸
      if (!inner) return false
      inner.click()
      return true
    }""", name)
    if not clicked:
        return False
    page.wait_for_timeout(4000)
    return True


def seen_path() -> Path:
    return state_dir() / "seen.json"


def load_seen() -> set:
    try:
        return set(json.loads(seen_path().read_text("utf-8")))
    except (OSError, ValueError):
        return set()


def save_seen(keys: set) -> None:
    seen_path().parent.mkdir(parents=True, exist_ok=True)
    seen_path().write_text(json.dumps(sorted(keys)[-5000:]), "utf-8")


def reopen_tabs(cdp: str) -> None:
    """상시 크롬의 Zalo 탭을 디버그 주소(HTTP)로 닫고 새 탭을 연다."""
    import urllib.request
    with urllib.request.urlopen(f"{cdp}/json/list", timeout=20) as r:
        targets = json.loads(r.read())
    # 새 탭을 먼저 연다 — 하나뿐인 탭을 먼저 닫으면 크롬까지 꺼진다(2026-12-23 실행 51267618962)
    urllib.request.urlopen(urllib.request.Request(f"{cdp}/json/new?https://chat.zalo.me/", method="PUT"), timeout=30).read()
    for t in targets:
        if t.get("type") == "page":
            try:
                urllib.request.urlopen(f"{cdp}/json/close/{t['id']}", timeout=20).read()
            except Exception:
                pass
    time.sleep(20)


def browser(pw):
    # 대표가 원격 화면에서 로그인한 일반 크롬에 그대로 붙는다(ZALO_CDP=그 크롬의 디버그 주소).
    # Playwright가 같은 프로필을 새로 열면 Zalo가 다른 기기로 보고 QR을 다시 띄움(2026-12-22 실행 51200932938·51204164360).
    cdp = os.getenv("ZALO_CDP")
    if cdp:
        try:
            return pw.chromium.connect_over_cdp(cdp, timeout=60000).contexts[0]
        except Error as exc:
            # 창(탭)이 멈춰 붙지 못함(2026-12-23 실행 51239977343 — 앞 진단이 탭을 멈춤): Zalo 탭만 닫고 새로 연다.
            # 크롬·프로필은 그대로라 로그인은 유지된다.
            print(f"상시 창 연결 실패({type(exc).__name__}) — Zalo 탭을 다시 엽니다")
            reopen_tabs(cdp)
            return pw.chromium.connect_over_cdp(cdp, timeout=60000).contexts[0]
    profile_dir().mkdir(parents=True, exist_ok=True)
    os.chmod(profile_dir(), 0o700)
    # 대표 집 PC(ZALO_HEADED=1): 화면에 보이는 창으로 열어 대표가 그 화면에서 직접 로그인한다(회사 PC에서 됐던 방식, 대표 2026-12-20).
    # VPS: 예전 화면 없는 모드(headless shell)에서는 Zalo QR이 '잘못된 QR'로 거절돼 --headless=new로 연다.
    headed = os.getenv("ZALO_HEADED") == "1"
    ctx = pw.chromium.launch_persistent_context(
        str(profile_dir()), headless=False, executable_path=os.getenv("ZALO_CHROMIUM") or None,
        args=(["--disable-blink-features=AutomationControlled"] if headed
              else ["--headless=new", "--disable-blink-features=AutomationControlled"]),
        user_agent=None if headed else UA, locale="vi-VN", timezone_id="Asia/Ho_Chi_Minh", viewport={"width": 1366, "height": 900})
    ctx.add_init_script("Object.defineProperty(navigator, 'webdriver', {get: () => undefined})")
    return ctx


def watch_hosts(page) -> dict:
    """진단: 실패한 요청의 호스트 이름만 센다(주소 뒤쪽·내용 없음)."""
    failed: dict = {}
    page.on("requestfailed", lambda r: failed.__setitem__(urlsplit(r.url).netloc, failed.get(urlsplit(r.url).netloc, 0) + 1))
    return failed


def watch_answers(page) -> dict:
    """진단: Zalo 쪽 응답을 '호스트+경로 HTTP상태'로만 센다(물음표 뒤 값·내용 없음) — QR 대기 요청이 실제로 오가는지 본다."""
    seen: dict = {}

    def on(r):
        u = urlsplit(r.url)
        if u.netloc.endswith("zalo.me"):
            k = f"{u.netloc}{u.path[:60]} {r.status}"
            seen[k] = seen.get(k, 0) + 1
    page.on("response", on)
    return seen


QR_STATE = r"""() => {
  const q = document.querySelector('canvas') || [...document.querySelectorAll('img')].find(i => /qr|data:image/i.test(i.src) && i.naturalWidth > 100)
  let mark = ''
  try { mark = q ? (q.tagName === 'CANVAS' ? q.toDataURL() : q.src) : '' } catch (e) { mark = 'unreadable' }
  let h = 0
  for (let i = 0; i < mark.length; i++) h = (h * 31 + mark.charCodeAt(i)) | 0
  const text = document.body ? document.body.innerText : ''
  const words = ['hết hạn', 'Lấy mã mới', 'quét', 'Xác nhận', 'expired', 'không hợp lệ'].filter(w => text.toLowerCase().includes(w.toLowerCase()))
  return {qr: q ? h : null, words}
}"""


SAME_SITE = {"no_restriction": "None", "none": "None", "lax": "Lax", "strict": "Strict"}


def cookies_from(text: str) -> list[dict]:
    """대표 PC 브라우저의 Zalo 로그인 쿠키(Cookie-Editor 'JSON' 내보내기 또는 'a=b; c=d' 글자)를 브라우저에 넣을 모양으로.
    zalo.me 쿠키만 받는다. 값은 돌려주기만 하고 찍지 않는다."""
    text = (text or "").strip()
    out = []
    if text.startswith("["):
        for c in json.loads(text):
            domain = str(c.get("domain") or "")
            if not (domain.lstrip(".") == "zalo.me" or domain.endswith(".zalo.me")) or not c.get("name"):
                continue
            item = {"name": str(c["name"]), "value": str(c.get("value") or ""), "domain": domain, "path": c.get("path") or "/",
                    "secure": bool(c.get("secure")), "httpOnly": bool(c.get("httpOnly"))}
            same = SAME_SITE.get(str(c.get("sameSite") or "").lower())
            if same:
                item["sameSite"] = same
            if c.get("expirationDate") and not c.get("session"):
                item["expires"] = float(c["expirationDate"])
            out.append(item)
    else:
        for part in text.split(";"):
            name, _, value = part.strip().partition("=")
            if name and value:
                out.append({"name": name, "value": value, "domain": ".zalo.me", "path": "/", "secure": True})
    return out


def import_cookies(ctx, text: str) -> bool:
    """PC에서 로그인한 Zalo Web 상태를 수집용 컴퓨터 브라우저에 옮긴다(QR 없이, 대표 2026-12-20 '안 했던 방법')."""
    items = cookies_from(text)
    print(f"받은 Zalo 쿠키 {len(items)}개")
    if not items:
        return False
    ctx.add_cookies(items)
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    page.goto(ZALO, wait_until="domcontentloaded", timeout=60000)
    for _ in range(6):
        page.wait_for_timeout(5000)
        if logged_in(page):
            print("Zalo 로그인 옮기기 성공 — 로그인 상태를 수집용 컴퓨터에 저장했습니다")
            return True
    print(f"옮긴 뒤에도 로그인 화면 — 화면 호스트 {urlsplit(page.url).netloc}")
    return False


MENU_JS = r"""() => {
  const head = [...document.querySelectorAll('div, span, h1, h2, h3, p')].find(e => e.children.length === 0 && /Đăng nhập qua mã QR|Log in with QR/i.test(e.innerText || ''))
  if (!head) return false
  let box = head.parentElement
  for (let i = 0; i < 3 && box; i++, box = box.parentElement) {
    const btn = [...box.querySelectorAll('button, a, i, svg, span, div')].filter(e => e !== head && !e.contains(head) && e.getClientRects().length && !(e.innerText || '').trim()).pop()
    if (btn) { (btn.closest('button, a, div, span') || btn).dispatchEvent(new MouseEvent('click', {bubbles: true})); return true }
  }
  return false
}"""


def login_menu(page) -> str:
    """QR 화면 오른쪽 위 메뉴(≡)를 열어 다른 로그인 방법(전화번호 등)의 이름만 찍고 닫는다 — QR 대신 쓸 방법 확인(대표 2026-12-20). 화면 글자만, 값 없음."""
    try:
        before = set(page.inner_text("body", timeout=5000).splitlines())
        if not page.evaluate(MENU_JS):
            print("로그인 메뉴 버튼 못 찾음")
            return "로그인 메뉴 버튼 못 찾음"
        page.wait_for_timeout(1500)
        new = [t.strip() for t in page.inner_text("body", timeout=5000).splitlines() if t.strip() and t not in before]
        line = f"로그인 메뉴 항목: {json.dumps(new[:10], ensure_ascii=False)}"
        print(line)
        page.screenshot(path=str(Path(os.getenv("ZALO_QR_DIR", "/tmp/zalo-qr")) / "menu.png"), timeout=10000)
        page.keyboard.press("Escape")
        page.wait_for_timeout(800)
        return line
    except Error as exc:
        print(f"로그인 메뉴 확인 실패: {type(exc).__name__}")
        return f"로그인 메뉴 확인 실패: {type(exc).__name__}"


def qr_text(png: bytes) -> str:
    """화면 사진에서 QR 내용을 읽어 실행 기록에 바로 찍을 글자 QR로(대표 2026-12-22: 파일로 받으면 1분 넘게 걸려 만료).
    읽기 도구(opencv·qrcode)가 없거나 못 읽으면 빈 글자 — 로그인 대기는 그대로."""
    try:
        import cv2, numpy as np, qrcode, io, zxingcpp  # Zalo QR은 점 모양이라 opencv 기본 판독기로는 못 읽음 — zxing으로 읽는다
        img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)
        found = [r.text for r in zxingcpp.read_barcodes(img) if r.text]
        if not found:
            return ""
        data = found[0]
        q = qrcode.QRCode(border=2)
        q.add_data(data)
        out = io.StringIO()
        q.print_ascii(out=out, invert=True)
        return out.getvalue()
    except Exception:
        return ""


def login(ctx, wait: int) -> bool:
    qr = Path(os.getenv("ZALO_QR_DIR", "/tmp/zalo-qr"))
    qr.mkdir(parents=True, exist_ok=True)
    page = ctx.pages[0] if ctx.pages else ctx.new_page()
    failed, answers = watch_hosts(page), watch_answers(page)
    ua = page.evaluate("navigator.userAgent")
    print(f"브라우저: {'화면 없는 표시 있음' if 'Headless' in ua else '일반 크롬 표시'} · webdriver={page.evaluate('navigator.webdriver')}")
    page.goto(ZALO, wait_until="domcontentloaded", timeout=60000)  # 이미 로그인된 세션이면 새 로그인을 하지 않는다(계정 보호, 대표 2026-12-20)
    page.wait_for_timeout(8000)
    if logged_in(page):
        (qr / "LOGGED_IN").write_text("ok")
        print("이미 로그인된 세션이 있음 — 새 로그인 안 함")
        return True
    page.goto(LOGIN, wait_until="domcontentloaded", timeout=60000)
    page.wait_for_timeout(5000)
    menu = login_menu(page)
    start, last_state = time.time(), None
    end, host, tries, errors = time.time() + wait, "", 0, {}
    refreshed = 0

    def step(name, fn):
        """한 동작이 시간 초과·화면 바뀜으로 실패해도 로그인 대기를 끝내지 않는다(단계 이름과 오류 종류만 처음 한 번 찍음)."""
        try:
            return fn()
        except Error as exc:
            if name not in errors:
                print(f"단계 {name} 실패: {type(exc).__name__}")
            errors[name] = errors.get(name, 0) + 1
            return None

    while time.time() < end:
        page.wait_for_timeout(5000)
        tries += 1
        if urlsplit(page.url).netloc != host:
            host = urlsplit(page.url).netloc
            print(f"화면 호스트: {host}")
        body = step("read", lambda: page.inner_text("body", timeout=5000)) or ""
        state = step("qr", lambda: page.evaluate(QR_STATE))
        if state and state != last_state:
            last_state = state
            print(f"{int(time.time() - start)}초: QR {'있음 #' + str(state['qr'] % 10000) if state['qr'] is not None else '없음'} · 화면 낱말 {state['words']}")
            if state.get("qr") is not None:
                png = step("shot", lambda: page.screenshot(timeout=10000, animations="disabled"))
                art = qr_text(png) if png else ""
                print(("▼ 지금 QR — 휴대폰 Zalo로 바로 찍으세요\n" + art) if art else "QR 글자 변환 실패(사진 파일로만)", flush=True)
        if tries % 6 == 0 and "Đang đăng nhập" in body:  # '로그인 중'에서 30초 넘게 멈춤
            print(f"로그인 중 화면에서 멈춤 — 다시 엶(실패 요청 호스트: {json.dumps(failed)})")
            step("reopen", lambda: page.goto(LOGIN, wait_until="domcontentloaded", timeout=30000))
        if step("check", lambda: logged_in(page)):
            (qr / "LOGGED_IN").write_text("ok")
            print("Zalo 로그인됨 — 로그인 상태를 수집용 컴퓨터에 저장했습니다")
            return True
        for word in ("Lấy mã mới", "Get new code"):  # QR 만료 화면 — 한 실행에 새 QR은 최대 2번(반복 시도 금지)
            if word in body and refreshed < 2:
                refreshed += 1
                step("refresh", lambda: page.get_by_text(word, exact=False).first.click(timeout=3000))
        step("shot", lambda: page.screenshot(path=str(qr / "qr.png"), timeout=10000, animations="disabled"))
    print(f"실패 단계 횟수: {json.dumps(errors)} · 실패 요청 호스트: {json.dumps(failed)}")
    print("Zalo 응답(많은 순): " + json.dumps(dict(sorted(answers.items(), key=lambda kv: -kv[1])[:15]), ensure_ascii=False))
    print(menu)  # 실행 결과는 끝 5줄만 보이므로 메뉴 항목을 끝에 한 번 더
    print("로그인 대기 시간 끝 — 로그인되지 않음")
    return False


def collect(page, groups: list[str], limit: int):
    """채용 그룹을 하나씩 열어 아직 안 본 글을 limit건까지 돌려준다. (글 목록, 읽은 그룹 수)"""
    seen, out, opened = load_seen(), [], 0
    for name in groups:
        if len(out) >= limit:
            break
        if not open_group(page, name):
            print(f"방 열기 실패: {name}")
            continue
        try:
            loaded, boxes = page.evaluate(LOAD_PHOTOS_JS)
            print(f"{name}: 포스터 칸 {boxes}개 중 {loaded}개 불러옴")
            rows = read_group(page, name)
        except ValueError as exc:
            print(f"방 읽기 실패: {name} — {exc}")
            continue  # 미리 보기 글을 눌렀거나 글 없음 — 대화 이름이 아님
        opened += 1
        for job in jobs(rows, name, seen, lambda src: photo_of(page, src)):
            out.append(job)
            if len(out) >= limit:
                break
    return out, opened


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    mode = p.add_mutually_exclusive_group(required=True)
    mode.add_argument("--login", action="store_true")
    mode.add_argument("--import-cookies", action="store_true", help="환경 값 ZALO_COOKIES의 PC 로그인 쿠키를 옮김")
    mode.add_argument("--probe", action="store_true")
    mode.add_argument("--dry-run", action="store_true")
    mode.add_argument("--save", type=int, metavar="N")
    p.add_argument("--group", action="append", default=[], help="Zalo에 표시된 정확한 그룹 이름(여러 번 가능, 비우면 자동으로 찾음)")
    p.add_argument("--wait", type=int, default=300, help="--login 대기 초")
    args = p.parse_args(argv)
    if (args.dry_run or args.save) and not intake_send.has_key():
        p.error("INTAKE_RECEIVE_KEY가 필요합니다")
    limit = max(1, min(args.save or 5, 20))  # 시험 실행도 5건(받는 곳의 AI 판독 비용)
    with sync_playwright() as pw:
        ctx = browser(pw)
        try:
            if args.login:
                return 0 if login(ctx, args.wait) else 1
            if args.import_cookies:
                return 0 if import_cookies(ctx, os.getenv("ZALO_COOKIES", "")) else 1
            zalo_tabs = [t for t in ctx.pages if urlsplit(t.url).netloc == urlsplit(ZALO).netloc]
            page = zalo_tabs[0] if zalo_tabs else (ctx.pages[0] if ctx.pages else ctx.new_page())
            if not zalo_tabs:  # 상시 Zalo 창은 새로 고치지 않는다(창이 켜진 동안 받은 글을 그대로 읽음)
                page.goto(ZALO, wait_until="domcontentloaded")
            for _ in range(10):  # VPS에서 Zalo 첫 화면이 8초보다 늦게 뜸(2026-12-22 원격 로그인 직후 확인 실패) — 최대 50초 기다림
                page.wait_for_timeout(5000)
                if logged_in(page):
                    break
            if not logged_in(page):
                state = page.evaluate(QR_STATE)
                print(f"로그인 화면 확인: 호스트 {urlsplit(page.url).netloc} · QR {'있음' if state['qr'] is not None else '없음'} · 화면 낱말 {state['words']}")
                # 진단(2026-12-22 로그인된 크롬에 붙어도 QR): 로그인 안 된 화면의 안내 글만(숫자는 가림) — 로그인 화면에는 대화 내용이 없다
                text = re.sub(r"\d", "#", (page.inner_text("body", timeout=5000) or "")[:400]).replace("\n", " / ")
                print(f"화면 경로 {urlsplit(page.url).path} · 제목 {page.title()!r} · 탭 {len(page.context.pages)}개 · 화면 글: {text}")
                print("::error title=Zalo 로그인 필요::로그인 상태가 없거나 끝났습니다 — crawl-zalo 실행을 login으로 한 번 돌려 QR을 찍어 주세요")
                return 2
            groups = [g.strip() for g in args.group if g.strip()] or find_groups(page)
            print(f"채용 방 이름: {groups}")
            if args.probe:
                print(f"로그인됨 · 채용 그룹 후보 {len(groups)}개")
                senders = []
                for name in groups:
                    if open_group(page, name):
                        shape(page, name)
                        days = [posted_day(r["day"]) or "날짜 없음" for r in read_group(page, name)]
                        print(f"[구조] {name} 게시일: { {d: days.count(d) for d in dict.fromkeys(days)} } · 글 밖 칸 {page.evaluate(OUTSIDE_JS)}")
                        senders += page.evaluate(SENDERS_JS)
                print(f"[보낸 사람] 이름 없이 사람 수만: {json.dumps(sender_kinds(senders), ensure_ascii=False)}")
                return 0
            batch, opened = collect(page, groups, limit)
        finally:
            if not os.getenv("ZALO_CDP"):  # 붙은 크롬은 워크플로가 닫는다(로그인 프로필을 정상 종료로 저장)
                ctx.close()
    print(f"채용 그룹 후보 {len(groups)}개 · 연 그룹 {opened}개 · 새 글 {len(batch)}건")
    if args.dry_run:
        kinds = {}
        for job in batch:
            status, got = intake_send.ask(job, dry_run=True)
            k = f"{status}:{got.get('status') or got.get('error') or '-'}"
            kinds[k] = kinds.get(k, 0) + 1
        print(f"저장 없는 시험 답: {json.dumps(kinds, ensure_ascii=False)}")
        return 0
    resent = intake_send.resend()
    print(f"지난번 못 보낸 글 다시 보냄: {json.dumps(resent)}")
    seen = load_seen()
    for job in batch:
        read_at = datetime.now(timezone.utc).isoformat()
        out = intake_send.send(job, read_at=read_at)
        intake_send.report(out, source="zalo", read_at=read_at)
        seen.add(job["_seen"])  # 못 보낸 글은 보내기 쪽이 쌓아 두고 다음 실행 첫머리에 다시 보낸다
    save_seen(seen)
    (state_dir() / "READY").write_text("ok")  # 첫 저장 실행이 끝나면 정기 실행이 돈다
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (Error, ValueError) as exc:
        raise SystemExit(f"Zalo 수집 중단: {type(exc).__name__} (연결·로그인·화면 구조·접수 설정 확인)") from None
