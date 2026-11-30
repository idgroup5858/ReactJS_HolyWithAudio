import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { surahApi } from '../api/client.js'
import {
  cancelDownload,
  deleteAudio,
  download,
  expectedSize,
  useAudioReady,
  useDownload,
} from '../audio/downloads.js'
import { formatBytes } from '../audio/format.js'
import {
  pause,
  playFrom,
  playOrResumeAyah,
  preparePlayback,
  resume,
  stop,
  usePlayback,
} from '../audio/player.js'
import { reciterById, reciterLabel, useReciterId } from '../audio/reciters.js'
import { loadMushafPage } from '../lib/mushaf.js'
import { Button, Card, Progress, cn } from './Ui.jsx'

/* ---------------- Belgilar ---------------- */

function Svg({ className = 'h-4 w-4', children, fill = 'none' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill={fill}
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {children}
    </svg>
  )
}

export const AudioIcon = {
  Headphones: (props) => (
    <Svg {...props}>
      <path d="M3 18v-6a9 9 0 0118 0v6" />
      <path d="M21 19a2 2 0 01-2 2h-1a2 2 0 01-2-2v-3a2 2 0 012-2h3zM3 19a2 2 0 002 2h1a2 2 0 002-2v-3a2 2 0 00-2-2H3z" />
    </Svg>
  ),
  Download: (props) => (
    <Svg {...props}>
      <path d="M12 3v12M7 10l5 5 5-5M5 21h14" />
    </Svg>
  ),
  Play: (props) => (
    <Svg {...props} fill="currentColor">
      <path d="M7 4.5v15l12-7.5z" strokeWidth="1.5" />
    </Svg>
  ),
  Pause: (props) => (
    <Svg {...props} fill="currentColor">
      <rect x="6" y="4.5" width="4" height="15" rx="1" strokeWidth="0" />
      <rect x="14" y="4.5" width="4" height="15" rx="1" strokeWidth="0" />
    </Svg>
  ),
  Stop: (props) => (
    <Svg {...props} fill="currentColor">
      <rect x="6" y="6" width="12" height="12" rx="1.5" strokeWidth="0" />
    </Svg>
  ),
  Trash: (props) => (
    <Svg {...props}>
      <path d="M3 6h18M8 6V4a1 1 0 011-1h6a1 1 0 011 1v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
    </Svg>
  ),
}

/* ---------------- Sura nomlari ---------------- */

let surahNamesRequest = null

/** { [raqam]: "Fotiha" } — ro'yxat bir marta yuklanadi */
export function useSurahNameMap() {
  const [names, setNames] = useState({})
  useEffect(() => {
    let cancelled = false
    surahNamesRequest ??= surahApi
      .list()
      .then((list) =>
        Object.fromEntries((Array.isArray(list) ? list : []).map((surah) => [surah.number, surah.nameUz])),
      )
      .catch(() => {
        surahNamesRequest = null
        return {}
      })
    surahNamesRequest.then((map) => {
      if (!cancelled) setNames(map)
    })
    return () => {
      cancelled = true
    }
  }, [])
  return names
}

/* ---------------- Yuklash kartasi ---------------- */

function AudioRow({ icon, tone = 'accent', title, subtitle, action }) {
  return (
    <div className="flex items-center gap-3">
      <span
        className={cn(
          'flex h-9 w-9 flex-none items-center justify-center rounded-full',
          tone === 'danger' ? 'bg-red-500/12 text-red-500' : 'bg-accent/12 text-accent',
        )}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-ink block truncate text-sm font-semibold">{title}</span>
        <span className="text-ink-faint line-clamp-2 block text-xs tabular-nums">{subtitle}</span>
      </span>
      {action}
    </div>
  )
}

/**
 * Suraning qiroati: yuklash, jarayon va o'chirish. Audio butun Qur'on uchun emas, faqat shu
 * sura uchun yuklanadi. `title` — betda bir nechta sura bo'lsa, qaysi suraniki ekanini ajratadi.
 */
export function AudioDownloadCard({ surahNumber, title = null }) {
  const state = useDownload(surahNumber)
  const reciterId = useReciterId()
  /* Hajm qaysi qori va sura uchun so'ralgani bilan birga saqlanadi — boshqasiga o'tilganda eskisi ko'rinmaydi */
  const sizeKey = `${reciterId}:${surahNumber}`
  const [sized, setSized] = useState({ key: null, bytes: null })
  const expected = sized.key === sizeKey ? sized.bytes : null

  useEffect(() => {
    if (state.status !== 'absent') return
    let cancelled = false
    expectedSize(surahNumber).then((bytes) => {
      if (!cancelled) setSized({ key: sizeKey, bytes })
    })
    return () => {
      cancelled = true
    }
  }, [surahNumber, sizeKey, state.status])

  /* Yuklangan sura oldindan ijroga tayyorlanadi — tugma bosilganda qiroat darhol boshlanadi */
  useEffect(() => {
    if (state.status === 'ready') preparePlayback(surahNumber)
  }, [surahNumber, sizeKey, state.status])

  let content = null
  if (state.status === 'progress') {
    const percent = state.total ? Math.min(100, Math.floor((state.done / state.total) * 100)) : 0
    content = (
      <>
        <AudioRow
          icon={<AudioIcon.Download className="h-[18px] w-[18px]" />}
          title={`Yuklanmoqda… ${percent}%`}
          subtitle={
            state.total
              ? `${formatBytes(state.done)} / ${formatBytes(state.total)}`
              : formatBytes(state.done)
          }
          action={
            <Button size="sm" onClick={() => cancelDownload(surahNumber)}>
              Toʻxtatish
            </Button>
          }
        />
        <Progress value={percent} total={100} className="mt-3" />
      </>
    )
  } else if (state.status === 'ready') {
    content = (
      <AudioRow
        icon={<AudioIcon.Headphones className="h-[18px] w-[18px]" />}
        title={title ? `${title} · yuklangan` : 'Qiroat yuklangan'}
        subtitle={`${formatBytes(state.bytes)} · oyat raqamini bosib tinglang`}
        action={
          <Button variant="danger" size="sm" onClick={() => deleteAudio(surahNumber)}>
            Oʻchirish
          </Button>
        }
      />
    )
  } else if (state.status === 'failed') {
    content = (
      <AudioRow
        tone="danger"
        icon={<AudioIcon.Download className="h-[18px] w-[18px]" />}
        title="Yuklab boʻlmadi"
        subtitle={state.error || 'Internet aloqasini tekshiring'}
        action={
          <Button variant="primary" size="sm" onClick={() => download(surahNumber)}>
            Qayta urinish
          </Button>
        }
      />
    )
  } else {
    content = (
      <AudioRow
        icon={<AudioIcon.Headphones className="h-[18px] w-[18px]" />}
        title={title ?? 'Qiroatni yuklab olish'}
        subtitle={
          expected
            ? `Taxminan ${formatBytes(expected)} · keyin internetsiz tinglanadi`
            : 'Yuklangach internetsiz tinglanadi'
        }
        action={
          <Button variant="primary" size="sm" onClick={() => download(surahNumber)}>
            <AudioIcon.Download className="h-3.5 w-3.5" />
            Yuklash
          </Button>
        }
      />
    )
  }

  return <Card className="px-4 py-3">{content}</Card>
}

/**
 * Qiroat kartalari — audio sura-ba-sura yuklanadi, shuning uchun ekrandagi har bir sura uchun
 * alohida karta. `surahs` — [{ number, name }].
 */
export function SurahAudioCards({ surahs, className }) {
  if (!surahs?.length) return null
  return (
    <div className={cn('space-y-3', className)}>
      {surahs.map(({ number, name }) => (
        <AudioDownloadCard
          key={number}
          surahNumber={number}
          title={surahs.length > 1 ? `${name ?? `${number}-sura`} qiroati` : null}
        />
      ))}
    </div>
  )
}

/**
 * Mushaf betidagi barcha suralar uchun qiroat kartalari: bitta bet ikki suradan iborat bo'lishi
 * mumkin (masalan 293-bet), audio esa sura-ba-sura yuklanadi.
 */
export function PageAudioCards({ pageNumber, className }) {
  const [numbers, setNumbers] = useState([])
  const names = useSurahNameMap()

  useEffect(() => {
    if (!pageNumber) return
    let cancelled = false
    loadMushafPage(pageNumber)
      .then((page) => {
        if (cancelled) return
        setNumbers([
          ...new Set(page.lines.flatMap((line) => line.words.map((word) => word.surahNumber))),
        ])
      })
      .catch(() => {
        if (!cancelled) setNumbers([])
      })
    return () => {
      cancelled = true
    }
  }, [pageNumber])

  return (
    <SurahAudioCards
      surahs={numbers.map((number) => ({ number, name: names[number] }))}
      className={className}
    />
  )
}

/* ---------------- Oyat tugmalari ---------------- */

const ROUND_BUTTON =
  'inline-flex h-7 w-7 flex-none cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-accent focus-visible:outline-2 focus-visible:outline-offset-2'

/** Oyat qatoridagi kichik qiroat tugmalari: o'qish / to'xtatib turish va to'xtatish */
export function AyahAudioButtons({ surahNumber, ayahNumber }) {
  const ready = useAudioReady(surahNumber)
  const key = `${surahNumber}:${ayahNumber}`
  const playing = usePlayback(
    (state) => state.verseKey === key && state.isPlaying && !state.singleWord,
  )
  if (!ready) return null

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => (playing ? pause() : playOrResumeAyah(surahNumber, ayahNumber))}
        title={playing ? 'Toʻxtatib turish' : 'Oyatni oʻqish'}
        aria-label={playing ? 'Toʻxtatib turish' : 'Oyatni oʻqish'}
        className={cn(
          ROUND_BUTTON,
          playing ? 'bg-accent text-white' : 'bg-accent/12 text-accent hover:bg-accent/20',
        )}
      >
        {playing ? <AudioIcon.Pause className="h-3.5 w-3.5" /> : <AudioIcon.Play className="h-3.5 w-3.5" />}
      </button>
      {playing ? (
        <button
          type="button"
          onClick={stop}
          title="Toʻxtatish"
          aria-label="Toʻxtatish"
          className={cn(ROUND_BUTTON, 'bg-surface-2 text-ink-soft hover:text-ink')}
        >
          <AudioIcon.Stop className="h-3 w-3" />
        </button>
      ) : null}
    </span>
  )
}

/* ---------------- Mushaf betidagi oyat menyusi ---------------- */

function MenuButton({ label, onClick, primary = false, children }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      aria-label={label}
      className={cn(
        'inline-flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-full transition-colors',
        primary ? 'bg-accent text-bg hover:bg-accent-hover' : 'bg-surface-2 text-ink-soft hover:text-ink',
      )}
    >
      {children}
    </button>
  )
}

const MENU_GAP = 4

/**
 * Oyat raqami bosilganda aynan o'sha joyda chiqadigan boshqaruv: o'qish, to'xtatish, davomi.
 * Matn ustiga alohida qatlam bo'lib chiziladi — satr eni va shrift o'lchami o'zgarmaydi.
 */
export function AyahMenu({ surahNumber, ayahNumber, anchor, onClose }) {
  const ready = useAudioReady(surahNumber)
  const key = `${surahNumber}:${ayahNumber}`
  const playing = usePlayback(
    (state) => state.verseKey === key && state.isPlaying && !state.singleWord,
  )
  const menuRef = useRef(null)
  const [position, setPosition] = useState(null)

  /* Raqam ostiga qo'yiladi va ekran chetidan chiqib ketmaydi */
  useLayoutEffect(() => {
    function place() {
      const menu = menuRef.current
      if (!anchor?.isConnected || !menu) return
      const rect = anchor.getBoundingClientRect()
      const width = menu.offsetWidth
      const height = menu.offsetHeight
      const left = Math.min(
        Math.max(8, rect.left + rect.width / 2 - width / 2),
        window.innerWidth - width - 8,
      )
      const below = rect.bottom + MENU_GAP
      const top = below + height > window.innerHeight - 8 ? rect.top - height - MENU_GAP : below
      setPosition({ left, top })
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [anchor, ready, playing])

  useEffect(() => {
    function onPointerDown(event) {
      if (menuRef.current?.contains(event.target) || anchor?.contains(event.target)) return
      onClose()
    }
    function onKeyDown(event) {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [anchor, onClose])

  return createPortal(
    <div
      ref={menuRef}
      role="toolbar"
      aria-label={`${key} oyat qiroati`}
      dir="ltr"
      className="bg-surface border-accent/45 animate-fade fixed z-50 flex items-center gap-1 rounded-2xl border px-1.5 py-[5px] font-sans shadow-lg"
      style={{
        left: position?.left ?? -9999,
        top: position?.top ?? -9999,
        visibility: position ? 'visible' : 'hidden',
      }}
    >
      <span className="text-ink-faint px-1 text-[11px] font-bold">{ayahNumber}</span>
      {ready ? (
        <>
          {playing ? (
            <MenuButton label="Toʻxtatib turish" onClick={pause}>
              <AudioIcon.Pause className="h-4 w-4" />
            </MenuButton>
          ) : (
            <MenuButton
              label="Oyatni oʻqish"
              primary
              onClick={() => playOrResumeAyah(surahNumber, ayahNumber)}
            >
              <AudioIcon.Play className="h-4 w-4" />
            </MenuButton>
          )}
          <MenuButton
            label="Toʻxtatish"
            onClick={() => {
              stop()
              onClose()
            }}
          >
            <AudioIcon.Stop className="h-3.5 w-3.5" />
          </MenuButton>
          <button
            type="button"
            onClick={() => playFrom(surahNumber, ayahNumber)}
            title="Shu oyatdan sura oxirigacha"
            className="text-accent hover:bg-accent/12 cursor-pointer rounded-full px-2 py-[5px] text-[11px] font-semibold transition-colors"
          >
            Davomi
          </button>
        </>
      ) : (
        <span className="text-ink-faint px-1 text-[11px]">qiroat yuklanmagan</span>
      )}
    </div>,
    document.body,
  )
}

/* ---------------- Hozir o'qilmoqda ---------------- */

/**
 * Ijro paytida pastda turadigan kichik panel: qaysi oyat o'qilayotgani, to'xtatib turish va
 * to'xtatish. Android nusxasidagi bildirishnoma boshqaruvining veb muqobili — sahifa
 * aylantirilib oyat ko'rinmay qolsa ham qiroatni boshqarish mumkin.
 */
export function NowPlayingBar() {
  const state = usePlayback()
  const reciterId = useReciterId()
  const names = useSurahNameMap()
  if (!state.surahNumber || state.singleWord || !state.verseKey) return null

  const [, ayah] = state.verseKey.split(':')
  const name = names[state.surahNumber] ?? `${state.surahNumber}-sura`

  return (
    <div className="animate-rise pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 lg:pl-64">
      <div className="bg-surface border-line pointer-events-auto flex max-w-full items-center gap-3 rounded-full border py-1.5 pr-1.5 pl-2 shadow-lg">
        <span className="bg-accent/12 text-accent flex h-8 w-8 flex-none items-center justify-center rounded-full">
          <AudioIcon.Headphones className="h-4 w-4" />
        </span>
        <Link
          to={`/surah/${state.surahNumber}#ayah-${ayah}`}
          className="min-w-0 hover:opacity-80"
          title="Oyatga oʻtish"
        >
          <span className="text-ink block truncate text-[13px] font-semibold">
            {name} · {state.verseKey}
          </span>
          <span className="text-ink-faint block truncate text-[11px]">
            {reciterLabel(reciterById(reciterId))}
          </span>
        </Link>
        <span className="flex flex-none items-center gap-1">
          <MenuButton
            label={state.isPlaying ? 'Toʻxtatib turish' : 'Davom ettirish'}
            primary={!state.isPlaying}
            onClick={state.isPlaying ? pause : resume}
          >
            {state.isPlaying ? <AudioIcon.Pause className="h-4 w-4" /> : <AudioIcon.Play className="h-4 w-4" />}
          </MenuButton>
          <MenuButton label="Toʻxtatish" onClick={stop}>
            <AudioIcon.Stop className="h-3.5 w-3.5" />
          </MenuButton>
        </span>
      </div>
    </div>
  )
}
