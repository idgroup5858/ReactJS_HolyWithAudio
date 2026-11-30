import { surahApi } from '../api/client.js'
import { loadSurahAudio, onBeforeRemove } from './downloads.js'
import { reciterById, reciterLabel, reciterStore } from './reciters.js'
import { fileIdOf, readAudioBlob } from './storage.js'
import { createStore, useStore } from './store.js'
import { ayahAt, wordAt } from './timings.js'

/**
 * Qiroatni boshqaradi.
 *
 * Sura bitta yaxlit mp3; oyat yoki so'z uning bir bo'lagi sifatida ijro etiladi — kerakli joyga
 * o'tiladi va bo'lak oxirida to'xtatiladi.
 *
 * Ishlash tezligi haqida: o'qilayotgan so'zni topish uchun pleyer vaqti qisqa oraliqda o'lchab
 * turiladi, lekin holat faqat **so'z almashganda** yangilanadi. Shu sababli ekran soniyasiga
 * o'nlab marta emas, so'z sayin bir marta (va faqat o'sha so'z) qayta chiziladi.
 *
 * Yuklangan sura ekran ochilganda oldindan tayyorlab qo'yiladi (preparePlayback): shunda tugma
 * bosilgan lahzaning o'zida ijro boshlanadi. Bu Safari (iPhone) uchun shart — u ovozni faqat
 * foydalanuvchi bosgan paytda yoqishga ruxsat beradi.
 *
 * Telefon qulf ekrani va klaviaturadagi media tugmalari Media Session orqali ishlaydi — Android
 * nusxasidagi bildirishnoma boshqaruvining veb muqobili.
 */

const IDLE = Object.freeze({
  surahNumber: null,
  /** Ijro etilayotgan oyat, "2:255" ko'rinishida */
  verseKey: null,
  /** Shu oyatning nechanchi so'zi o'qilyapti; noma'lum bo'lsa null */
  word: null,
  /**
   * Oyat jadvali so'zlarni mushafdan boshqacha raqamlagan (Kahf 60 kabi) — qaysi so'z o'qilayotgani
   * noma'lum, shuning uchun so'z o'rniga butun oyat yonadi
   */
  wholeVerse: false,
  isPlaying: false,
  /** Bitta so'z tinglanayotgan bo'lsa true — bunda pastdagi pleyer paneli ko'rinmaydi */
  singleWord: false,
})

export const playbackStore = createStore(IDLE)

/** So'z chegarasini sezilarli kechikishsiz ilg'aydigan oraliq */
const TICK_MS = 50
/** Bitta so'z yoki oyat bo'lagining eng qisqa uzunligi */
const MIN_CLIP_MS = 250

let element = null
/** Ijroga tayyorlangan suralar: "qori:sura" → { fileId, audio (vaqt jadvali), url } */
const prepared = new Map()
const preparing = new Map()
/** Hozir ochiq turgan sura */
let current = null
let clipEnd = null
let lastClip = null
/** Bo'lak oxiriga yetib to'xtagan bo'lsa true — «davom ettirish» bo'lakni boshidan o'qiydi */
let finished = false
let ticker = null
/** Har bir yangi buyruq raqami — eski, hali tugamagan buyruq yangisini buzmasligi uchun */
let request = 0

function patch(values) {
  const state = playbackStore.get()
  if (Object.keys(values).every((key) => Object.is(state[key], values[key]))) return
  playbackStore.set({ ...state, ...values })
}

function media() {
  if (element) return element
  element = new Audio()
  element.preload = 'auto'
  element.addEventListener('play', () => {
    patch({ isPlaying: true })
    startTicking()
  })
  element.addEventListener('pause', () => {
    stopTicking()
    patch({ isPlaying: false })
  })
  element.addEventListener('ended', () => finish())
  /* Fayl ochilmasa yoki buzilgan bo'lsa tugma "ijro etilmoqda" holatida qotib qolmasin */
  element.addEventListener('error', () => {
    if (!element.getAttribute('src')) return
    stopTicking()
    patch({ isPlaying: false, word: null, wholeVerse: false })
  })
  /* Fon vkladkada taymerlar sekinlashadi — timeupdate esa ishlashda davom etadi */
  element.addEventListener('timeupdate', track)
  return element
}

function startTicking() {
  if (ticker) return
  ticker = setInterval(track, TICK_MS)
}

function stopTicking() {
  clearInterval(ticker)
  ticker = null
}

/** Bo'lak (yoki sura) tugadi: yonib turgan so'z o'chadi */
function finish() {
  clipEnd = null
  finished = true
  stopTicking()
  patch({ isPlaying: false, word: null, wholeVerse: false })
  setMediaState('paused')
}

function track() {
  if (!element || !current) return
  /* To'xtagandan keyin ham bitta timeupdate keladi — u paytda vaqt bo'lak chegarasidan o'tib
     ketgan bo'ladi va keyingi oyatning so'zi yonib qolardi */
  if (finished || element.paused) return
  /* Yangi joyga o'tilayotganda vaqt hali eski — noto'g'ri oyat bir lahza yonmasin */
  if (element.seeking || element.readyState < 2) return
  const position = element.currentTime * 1000
  if (clipEnd !== null && position >= clipEnd) {
    element.pause()
    finish()
    return
  }
  const state = playbackStore.get()
  /* Bitta so'z tinglanayotganda oyat almashmaydi: so'z boshlanishi ba'zan oldingi oyat
     tugashidan biroz oldin turadi */
  const timing = state.singleWord
    ? current.audio.byAyah.get(Number(state.verseKey?.split(':')[1]))
    : ayahAt(current.audio, position)
  const verseKey = timing?.verseKey ?? state.verseKey
  patch({
    verseKey,
    word: timing ? wordAt(timing, position) : null,
    wholeVerse: Boolean(timing && !timing.wordsReliable && !state.singleWord),
  })
  if (verseKey !== state.verseKey) updateMediaSession()
}

/* ---------------- Tayyorlash ---------------- */

/**
 * Yuklangan surani ijroga tayyorlaydi: vaqt jadvali va fayl havolasi. Bir marta bajariladi,
 * keyingi chaqiriqlar tayyor natijani qaytaradi. Yuklanmagan bo'lsa null.
 */
export function preparePlayback(surahNumber) {
  const reciterId = reciterStore.get()
  const fileId = fileIdOf(reciterId, surahNumber)
  if (prepared.has(fileId)) return Promise.resolve(prepared.get(fileId))
  if (!preparing.has(fileId)) {
    const task = (async () => {
      const audio = await loadSurahAudio(reciterId, surahNumber)
      if (!audio) return null
      const blob = await readAudioBlob(fileId)
      if (reciterStore.get() !== reciterId || blob.size === 0) return null
      const entry = { fileId, audio, url: URL.createObjectURL(blob) }
      prepared.set(fileId, entry)
      return entry
    })()
      .catch(() => null)
      .finally(() => preparing.delete(fileId))
    preparing.set(fileId, task)
  }
  return preparing.get(fileId)
}

function release(fileId) {
  const entry = prepared.get(fileId)
  if (!entry) return
  URL.revokeObjectURL(entry.url)
  prepared.delete(fileId)
}

/**
 * Sura tayyor bo'lsa, ijro shu zahoti (bosish ichida) boshlanadi; aks holda avval tayyorlanadi.
 */
function withSurah(surahNumber, run) {
  const entry = prepared.get(fileIdOf(reciterStore.get(), surahNumber))
  if (entry) {
    run(entry)
    return
  }
  const token = ++request
  preparePlayback(surahNumber).then((ready) => {
    if (ready && token === request) run(ready)
  })
}

/* ---------------- Ijro ---------------- */

function begin(entry, clip) {
  request += 1
  const token = request
  const el = media()
  current = entry
  finished = false
  lastClip = clip
  clipEnd = clip.toMs != null ? Math.max(clip.toMs, clip.fromMs + MIN_CLIP_MS) : null
  playbackStore.set({
    surahNumber: clip.surahNumber,
    verseKey: clip.verseKey,
    word: clip.word ?? null,
    wholeVerse: Boolean(clip.wholeVerse),
    isPlaying: true,
    singleWord: clip.singleWord,
  })

  if (el.getAttribute('src') !== entry.url) el.src = entry.url
  /* Fayl hali ochilmagan bo'lsa ham bo'ladi — brauzer boshlanish joyini eslab qoladi */
  el.currentTime = clip.fromMs / 1000
  el.play()
    .then(() => {
      if (token === request) updateMediaSession()
    })
    .catch(() => {
      if (token !== request) return
      stopTicking()
      patch({ isPlaying: false, word: null, wholeVerse: false })
    })
}

/** Suraning bir oyatini boshidan oxirigacha o'qiydi */
export function playAyah(surahNumber, ayahNumber) {
  withSurah(surahNumber, (entry) => {
    const timing = entry.audio.byAyah.get(ayahNumber)
    if (!timing) return
    begin(entry, {
      surahNumber,
      fromMs: timing.start,
      toMs: timing.end,
      verseKey: timing.verseKey,
      wholeVerse: !timing.wordsReliable,
      singleWord: false,
    })
  })
}

/** Shu oyatdan boshlab sura oxirigacha ketma-ket o'qiydi */
export function playFrom(surahNumber, ayahNumber) {
  withSurah(surahNumber, (entry) => {
    const timing = entry.audio.byAyah.get(ayahNumber)
    if (!timing) return
    begin(entry, {
      surahNumber,
      fromMs: timing.start,
      toMs: null,
      verseKey: timing.verseKey,
      wholeVerse: !timing.wordsReliable,
      singleWord: false,
    })
  })
}

/** Bitta so'zni o'qiydi — so'z ustiga bosilganda */
export function playWord(surahNumber, ayahNumber, wordNumber) {
  withSurah(surahNumber, (entry) => {
    const timing = entry.audio.byAyah.get(ayahNumber)
    const segment = timing?.words.find((item) => item.position === wordNumber)
    if (!segment) return
    begin(entry, {
      surahNumber,
      fromMs: segment.start,
      toMs: segment.end,
      verseKey: timing.verseKey,
      singleWord: true,
      word: wordNumber,
    })
  })
}

export function pause() {
  element?.pause()
}

/** To'xtatib turilgan joydan davom etadi; bo'lak tugagan bo'lsa uni boshidan o'qiydi */
export function resume() {
  if (!element || !current || !playbackStore.get().surahNumber) return
  if (finished && lastClip) {
    begin(current, lastClip)
    return
  }
  element.play().catch(() => {})
}

/** Oyat tugmasi: shu oyat to'xtatib turilgan bo'lsa davom etadi, aks holda oyat boshidan o'qiladi */
export function playOrResumeAyah(surahNumber, ayahNumber) {
  const state = playbackStore.get()
  const paused =
    state.verseKey === `${surahNumber}:${ayahNumber}` &&
    !state.isPlaying &&
    !state.singleWord &&
    !finished
  if (paused) resume()
  else playAyah(surahNumber, ayahNumber)
}

export function stop() {
  request += 1
  clipEnd = null
  lastClip = null
  finished = false
  current = null
  stopTicking()
  if (element) {
    element.pause()
    element.removeAttribute('src')
    element.load()
  }
  playbackStore.set(IDLE)
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = null
    setMediaState('none')
  }
}

/* Qori almashtirilganda ijro to'xtatiladi: eski qori fayli yangi tanlov bilan aralashmasin */
let activeReciter = reciterStore.get()
reciterStore.subscribe(() => {
  if (reciterStore.get() === activeReciter) return
  activeReciter = reciterStore.get()
  stop()
  for (const fileId of [...prepared.keys()]) release(fileId)
})

/* Sura o'chirilsa, avval ijro to'xtatiladi va fayl havolasi yopiladi */
onBeforeRemove((fileIds) => {
  const ids = fileIds ?? [...prepared.keys()]
  if (current && (fileIds === null || ids.includes(current.fileId))) stop()
  ids.forEach(release)
})

/* ---------------- Media Session ---------------- */

let surahNames = null

function loadSurahNames() {
  surahNames ??= surahApi
    .list()
    .then((list) => Object.fromEntries((list ?? []).map((surah) => [surah.number, surah.nameUz])))
    .catch(() => {
      surahNames = null
      return {}
    })
  return surahNames
}

function setMediaState(value) {
  try {
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = value
  } catch {
    /* eski brauzer */
  }
}

let handlersReady = false

async function updateMediaSession() {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return
  if (!playbackStore.get().surahNumber) return
  if (!handlersReady) {
    handlersReady = true
    const actions = { play: resume, pause, stop }
    for (const [action, handler] of Object.entries(actions)) {
      try {
        navigator.mediaSession.setActionHandler(action, handler)
      } catch {
        /* bu amal qo'llab-quvvatlanmaydi */
      }
    }
  }
  const names = await loadSurahNames()
  const state = playbackStore.get()
  if (!state.surahNumber) return
  navigator.mediaSession.metadata = new MediaMetadata({
    title: `${names[state.surahNumber] ?? `${state.surahNumber}-sura`} · ${state.verseKey}`,
    artist: reciterLabel(reciterById(reciterStore.get())),
    album: "Qur'on",
  })
  setMediaState(state.isPlaying ? 'playing' : 'paused')
}

playbackStore.subscribe(() => {
  const { surahNumber, isPlaying } = playbackStore.get()
  if (surahNumber) setMediaState(isPlaying ? 'playing' : 'paused')
})

/* ---------------- React ---------------- */

export function usePlayback(selector = (state) => state) {
  return useStore(playbackStore, selector)
}
