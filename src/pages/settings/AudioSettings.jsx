import { useEffect, useState } from 'react'
import { AudioIcon, useSurahNameMap } from '../../components/Audio.jsx'
import { Badge, Button, Card, SectionTitle, cn } from '../../components/Ui.jsx'
import { deleteAllAudio, deleteAudio, storageSummary, useDownloads } from '../../audio/downloads.js'
import { formatBytes } from '../../audio/format.js'
import {
  RECITERS,
  reciterById,
  reciterLabel,
  setReciter,
  useReciterId,
} from '../../audio/reciters.js'

const TOTAL_SURAHS = 114

/**
 * Qori almashtirilganda ijro to'xtatiladi (player.js). Eski yuklamalar o'chirilmaydi — ular
 * o'z qorisi ostida qoladi va qori qaytarilsa yana ishlaydi.
 */
function ReciterSection({ reciterId }) {
  const active = reciterById(reciterId)

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <SectionTitle>Qori</SectionTitle>
          <p className="text-ink-faint mt-1 text-[13px]">
            Sura audiosi tanlangan qori ovozida yuklanadi. Qorini almashtirsangiz, avval
            yuklanganlari oʻz joyida qoladi.
          </p>
        </div>
        <Badge tone="accent">{active.name}</Badge>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {RECITERS.map((reciter) => {
          const selected = reciter.id === active.id
          return (
            <button
              key={reciter.id}
              type="button"
              onClick={() => setReciter(reciter.id)}
              aria-pressed={selected}
              title={reciterLabel(reciter)}
              className={cn(
                'flex cursor-pointer items-center gap-3 rounded-md border p-3.5 text-left transition-colors',
                selected
                  ? 'border-accent bg-accent/8'
                  : 'border-line bg-surface hover:border-accent/50',
              )}
            >
              <span
                className={cn(
                  'flex h-9 w-9 flex-none items-center justify-center rounded-full',
                  selected ? 'bg-accent text-white' : 'bg-surface-2 text-ink-soft',
                )}
              >
                <AudioIcon.Headphones className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0">
                <span className="text-ink block truncate text-sm font-semibold">
                  {reciter.name}
                </span>
                <span className="text-ink-faint block text-xs">{reciter.style}</span>
              </span>
            </button>
          )
        })}
      </div>
    </Card>
  )
}

function StatRow({ label, value, strong = false }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-[13px]">
      <span className="text-ink-faint">{label}</span>
      <span className={cn('font-semibold tabular-nums', strong ? 'text-accent' : 'text-ink')}>
        {value}
      </span>
    </div>
  )
}

function StorageSection({ reciterId }) {
  const downloads = useDownloads()
  const names = useSurahNameMap()
  const [summary, setSummary] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)

  /* Sura yuklab bo'linsa yoki o'chirilsa, egallangan joy qayta sanaladi (foiz o'zgarganda emas) */
  const readyKey = Object.entries(downloads)
    .filter(([, state]) => state.status === 'ready')
    .map(([surah]) => surah)
    .join(',')

  useEffect(() => {
    let cancelled = false
    storageSummary()
      .then((value) => {
        if (!cancelled) setSummary(value)
      })
      .catch(() => {
        if (!cancelled) setSummary({ totalBytes: 0, ready: [] })
      })
    return () => {
      cancelled = true
    }
  }, [reciterId, readyKey])

  const progress = Object.entries(downloads)
    .filter(([, state]) => state.status === 'progress')
    .map(([surah, state]) => ({
      surah: Number(surah),
      percent: state.total ? Math.min(100, Math.floor((state.done / state.total) * 100)) : 0,
    }))
  const rows = [
    ...(summary?.ready ?? []).filter((item) => !progress.some((p) => p.surah === item.surah)),
    ...progress,
  ].sort((a, b) => a.surah - b.surah)
  const total = summary?.totalBytes ?? 0
  const readyCount = summary?.ready.length ?? 0

  async function removeAll() {
    setBusy(true)
    try {
      await deleteAllAudio()
    } finally {
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <Card className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <SectionTitle>Yuklangan qiroatlar</SectionTitle>
          <p className="text-ink-faint mt-1 text-[13px]">
            Qiroat sura, sahifa yoki juz ekranidan yuklanadi —{' '}
            {reciterLabel(reciterById(reciterId))}
          </p>
        </div>
        {total > 0 ? <Badge tone="accent">{formatBytes(total)}</Badge> : null}
      </div>

      <div className="mt-5 space-y-2.5">
        <StatRow label="Shu qorida yuklangan suralar" value={`${readyCount} / ${TOTAL_SURAHS}`} />
        <StatRow
          label="Egallangan joy (barcha qorilar)"
          value={total > 0 ? formatBytes(total) : '—'}
          strong={total > 0}
        />
      </div>

      {summary && rows.length === 0 ? (
        <p className="text-ink-faint mt-5 text-[13px]">Hali birorta sura yuklanmagan.</p>
      ) : null}

      {rows.length > 0 ? (
        <div className="border-line divide-line mt-5 divide-y overflow-hidden rounded-md border">
          {rows.map((item) => (
            <div
              key={item.surah}
              className="bg-surface flex items-center gap-3 py-1.5 pr-1.5 pl-3.5 odd:bg-surface-2/40"
            >
              <span className="text-ink min-w-0 flex-1 truncate text-[13px] font-medium">
                {item.surah}. {names[item.surah] ?? `${item.surah}-sura`}
              </span>
              <span className="text-ink-faint text-xs tabular-nums">
                {item.percent != null
                  ? `yuklanmoqda… ${item.percent}%`
                  : formatBytes(item.bytes)}
              </span>
              <span className="flex h-[30px] w-[30px] items-center justify-center">
                {item.percent == null ? (
                  <button
                    type="button"
                    onClick={() => deleteAudio(item.surah)}
                    title={`${names[item.surah] ?? item.surah} qiroatini oʻchirish`}
                    aria-label={`${names[item.surah] ?? item.surah} qiroatini oʻchirish`}
                    className="flex h-[30px] w-[30px] cursor-pointer items-center justify-center rounded-md text-red-500 transition-colors hover:bg-red-500/10"
                  >
                    <AudioIcon.Trash className="h-4 w-4" />
                  </button>
                ) : null}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {confirming ? (
          <>
            <span className="text-ink-soft mr-1 text-[13px] font-semibold">
              Barcha qiroatlar oʻchirilsinmi?
            </span>
            <Button variant="danger" size="sm" onClick={removeAll} disabled={busy}>
              Ha, oʻchirish
            </Button>
            <Button size="sm" onClick={() => setConfirming(false)} disabled={busy}>
              Bekor qilish
            </Button>
          </>
        ) : (
          <Button variant="danger" size="sm" onClick={() => setConfirming(true)} disabled={total <= 0}>
            Barcha qiroatlarni oʻchirish
          </Button>
        )}
      </div>
    </Card>
  )
}

/** Sozlamalar → Qiroat: qori tanlash, egallangan joy, suralarni alohida yoki birdan o'chirish */
export default function AudioSettings() {
  const reciterId = useReciterId()

  return (
    <div className="space-y-5">
      <ReciterSection reciterId={reciterId} />
      <StorageSection reciterId={reciterId} />
      <p className="text-ink-faint text-[13px] leading-relaxed">
        Audio butun Qurʼon uchun emas, faqat ochilgan sura uchun yuklanadi: bir sura — bitta
        fayl va uning vaqt jadvali. Yuklangani shu qurilmada (brauzer xotirasida) qoladi va
        internetsiz ishlaydi; internet faqat qiroatni yuklab olishda kerak boʻladi. Brauzer
        maʼlumotlari tozalansa, yuklangan qiroatlar ham oʻchadi.
      </p>
    </div>
  )
}
