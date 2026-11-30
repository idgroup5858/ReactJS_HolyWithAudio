import { chapterAudio, isAbort, openAudioStream, sizeOf } from './remote.js'
import { reciterStore } from './reciters.js'
import * as storage from './storage.js'
import { createStore, useStore } from './store.js'
import { buildStoredTimings, glyphWordCounts, toSurahAudio } from './timings.js'

/**
 * Sura audiosini yuklaydi, saqlaydi va ijro uchun beradi.
 *
 * Audio butun Qur'on uchun emas, faqat ochilgan sura uchun yuklanadi: bir sura — bitta mp3 va
 * bitta vaqt jadvali. Yuklangani qurilmada qoladi va keyin internetsiz ishlatiladi.
 *
 * Yuklash tartibi ataylab shunday: avval vaqt jadvali yoziladi, keyin mp3. Mp3 to'liq
 * tugagandagina sura "tayyor" deb belgilanadi — yarim yuklangan sura ijroda ochilib qolmaydi.
 */

const CHUNK_BYTES = 1024 * 1024
const PROGRESS_INTERVAL_MS = 150

/** Suraning holatlari: absent → progress → ready, xato bo'lsa failed */
export const ABSENT = Object.freeze({ status: 'absent' })

/** Tanlangan qori uchun har bir suraning holati: { [sura raqami]: holat } */
export const downloadsStore = createStore({})

/** Ketayotgan yuklashlar: "qori:sura" → { controller, reciterId, surah, state, promise } */
const jobs = new Map()
const removeListeners = new Set()
const expectedSizes = new Map()
const surahAudios = new Map()

let reciterId = reciterStore.get()

/* Qori almashsa, holatlar boshqa qoriga tegishli bo'ladi — qaytadan o'qiladi */
reciterStore.subscribe(() => {
  const next = reciterStore.get()
  if (next === reciterId) return
  reciterId = next
  downloadsStore.set({})
  refreshDownloads()
})

/** Qurilmadagi yuklangan suralar va ketayotgan yuklashlardan holatni tiklaydi */
export async function refreshDownloads() {
  const id = reciterId
  let files = []
  try {
    files = await storage.listFiles()
  } catch {
    files = []
  }
  if (id !== reciterId) return
  const next = {}
  for (const file of files) {
    if (file.reciterId === id && file.complete) {
      next[file.surah] = { status: 'ready', bytes: file.stored }
    }
  }
  for (const job of jobs.values()) {
    if (job.reciterId === id && job.state) next[job.surah] = job.state
  }
  downloadsStore.set(next)
}

refreshDownloads()

/** O'chirishdan oldin pleyer ochiq faylni yopishi uchun */
export function onBeforeRemove(listener) {
  removeListeners.add(listener)
  return () => removeListeners.delete(listener)
}

async function notifyRemove(fileIds) {
  for (const listener of removeListeners) await listener(fileIds)
}

/**
 * Mp3 oqimini bo'laklab saqlaydi. Fayl qisman yuklangan bo'lsa, qolgan qismi so'raladi.
 * To'xtatilsa yoki uzilsa ham o'qib bo'lingan qism saqlanadi — keyingi safar shu yerdan davom etadi.
 */
async function fetchAudio(record, signal, onProgress) {
  const opened = await openAudioStream(record.audioUrl, record.stored, signal)
  if (opened.complete) {
    record.complete = true
    record.total = record.stored
    await storage.putFile({ ...record })
    return
  }
  if (opened.start === 0 && record.stored > 0) {
    record.stored = 0
    record.chunks = 0
    await storage.clearChunks({ ...record })
  }
  if (opened.total) record.total = opened.total

  const reader = opened.response.body.getReader()
  let parts = []
  let size = 0
  let reportedAt = 0

  async function flush() {
    if (!size) return
    const blob = new Blob(parts)
    const index = record.chunks
    record.stored += size
    record.chunks += 1
    parts = []
    size = 0
    await storage.appendChunk({ ...record }, index, blob)
  }

  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parts.push(value)
      size += value.byteLength
      const now = performance.now()
      if (now - reportedAt > PROGRESS_INTERVAL_MS) {
        reportedAt = now
        onProgress(record.stored + size, record.total)
      }
      if (size >= CHUNK_BYTES) await flush()
    }
  } catch (error) {
    await flush().catch(() => {})
    throw error
  }
  await flush()

  if (record.total && record.stored < record.total) throw new Error('Yuklash uzilib qoldi')
  record.complete = true
  record.total = record.stored
  await storage.putFile({ ...record })
}

/** Suraning qiroatini yuklashni boshlaydi (allaqachon ketayotgan bo'lsa — hech narsa qilmaydi) */
export function download(surahNumber) {
  const id = reciterId
  const fileId = storage.fileIdOf(id, surahNumber)
  if (jobs.has(fileId)) return

  const controller = new AbortController()
  const job = { controller, reciterId: id, surah: surahNumber, state: null, promise: null }
  jobs.set(fileId, job)

  function update(state) {
    job.state = state
    if (id === reciterId) downloadsStore.set((prev) => ({ ...prev, [surahNumber]: state }))
  }

  async function run() {
    const { signal } = controller
    update({ status: 'progress', done: 0, total: null })
    try {
      storage.requestPersistentStorage()
      let record = await storage.getFile(fileId)
      const timings = record ? await storage.getTimings(fileId) : null

      if (!record || !timings) {
        /* Ikkala API manzili ham ishlamasa, sababi bilan xato chiqadi */
        const info = await chapterAudio(id, surahNumber, signal)
        /* Jadvaldagi so'zlar mushafdagi so'zlarga mos kelishi shu yerda tekshiriladi */
        const counts = await glyphWordCounts(surahNumber)
        const stored = buildStoredTimings(surahNumber, id, info, counts)
        const declared =
          (await sizeOf(info.audio_url, signal)) ??
          (Number(info.file_size) > 0 ? Math.round(info.file_size) : null)
        record = {
          id: fileId,
          reciterId: id,
          surah: surahNumber,
          audioUrl: info.audio_url,
          total: declared,
          stored: 0,
          chunks: 0,
          complete: false,
          savedAt: Date.now(),
        }
        await storage.startFile(record, stored)
      }

      if (!record.complete) {
        update({ status: 'progress', done: record.stored, total: record.total })
        await fetchAudio(record, signal, (done, total) =>
          update({ status: 'progress', done, total }),
        )
      }
      surahAudios.delete(fileId)
      update({ status: 'ready', bytes: record.stored })
    } catch (error) {
      if (isAbort(error) || signal.aborted) update(ABSENT)
      else update({ status: 'failed', error: error?.message || 'Internet aloqasini tekshiring' })
    } finally {
      jobs.delete(fileId)
    }
  }

  job.promise = run()
}

export function cancelDownload(surahNumber) {
  jobs.get(storage.fileIdOf(reciterId, surahNumber))?.controller.abort()
}

/** Ketayotgan yuklash to'xtatiladi va oxirigacha yopilishi kutiladi */
async function stopJob(fileId) {
  const job = jobs.get(fileId)
  if (!job) return
  job.controller.abort()
  await job.promise?.catch(() => {})
}

export async function deleteAudio(surahNumber) {
  const id = reciterId
  const fileId = storage.fileIdOf(id, surahNumber)
  await stopJob(fileId)
  await notifyRemove([fileId])
  await storage.deleteFile(fileId)
  surahAudios.delete(fileId)
  if (id === reciterId) downloadsStore.set((prev) => ({ ...prev, [surahNumber]: ABSENT }))
}

/** Barcha qorilar bo'yicha hamma narsa o'chiriladi */
export async function deleteAllAudio() {
  await Promise.all([...jobs.keys()].map(stopJob))
  await notifyRemove(null)
  await storage.deleteAllFiles()
  surahAudios.clear()
  await refreshDownloads()
}

/** Yuklashdan oldin hajmni bilish uchun (bir marta so'raladi) */
export function expectedSize(surahNumber) {
  const id = reciterId
  const key = storage.fileIdOf(id, surahNumber)
  if (!expectedSizes.has(key)) {
    const request = (async () => {
      const info = await chapterAudio(id, surahNumber)
      return (
        (await sizeOf(info.audio_url)) ??
        (Number(info.file_size) > 0 ? Math.round(info.file_size) : null)
      )
    })().catch(() => {
      expectedSizes.delete(key)
      return null
    })
    expectedSizes.set(key, request)
  }
  return expectedSizes.get(key)
}

/** Yuklangan suraning vaqt jadvali (ijro uchun); yuklanmagan bo'lsa null */
export function loadSurahAudio(id, surahNumber) {
  const fileId = storage.fileIdOf(id, surahNumber)
  if (!surahAudios.has(fileId)) {
    const request = (async () => {
      const record = await storage.getFile(fileId)
      if (!record?.complete) return null
      const stored = await storage.getTimings(fileId)
      if (!stored) return null
      return toSurahAudio(stored, await glyphWordCounts(surahNumber))
    })()
      .catch(() => null)
      .then((audio) => {
        if (!audio) surahAudios.delete(fileId)
        return audio
      })
    surahAudios.set(fileId, request)
  }
  return surahAudios.get(fileId)
}

/** Sozlamalar uchun: egallangan joy (barcha qorilar) va shu qorida yuklangan suralar */
export async function storageSummary() {
  const files = await storage.listFiles()
  return {
    totalBytes: files.reduce((sum, file) => sum + (file.stored || 0), 0),
    ready: files
      .filter((file) => file.reciterId === reciterId && file.complete)
      .map((file) => ({ surah: file.surah, bytes: file.stored }))
      .sort((a, b) => a.surah - b.surah),
  }
}

export function useDownload(surahNumber) {
  return useStore(downloadsStore, (state) => state[surahNumber] ?? ABSENT)
}

export function useAudioReady(surahNumber) {
  return useStore(downloadsStore, (state) => state[surahNumber]?.status === 'ready')
}

export function useDownloads() {
  return useStore(downloadsStore)
}
