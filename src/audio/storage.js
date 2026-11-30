/**
 * Yuklab olingan qiroat qurilmada, brauzerning IndexedDB xotirasida turadi:
 *
 *   files   — "qori:sura" → { yuklangan bayt, umumiy hajm, tugaganmi } (kichik yozuv)
 *   timings — "qori:sura" → oyat va so'z vaqtlari jadvali
 *   chunks  — ["qori:sura", tartib raqami] → mp3 ning ~1 MB lik bo'lagi (Blob)
 *
 * Mp3 bo'laklarga bo'lib saqlanadi: yuklash uzilsa, saqlangan bo'laklardan keyingi qismi
 * so'raladi, ijroda esa bo'laklar bitta Blob ga ulanadi (brauzer ularni xotiraga to'liq
 * o'qimaydi — diskdagi fayl kabi ishlatadi). Bo'lak va yozuv bitta tranzaksiyada yoziladi,
 * shuning uchun yarim yuklangan sura hech qachon "tayyor" deb ko'rsatilmaydi.
 *
 * Electron ilovasi ham xuddi shu xotiradan foydalanadi (u ham Chromium).
 */

const DB_NAME = 'holy-audio'
const DB_VERSION = 1

let dbPromise = null

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('timings')) db.createObjectStore('timings')
      if (!db.objectStoreNames.contains('chunks')) {
        db.createObjectStore('chunks', { keyPath: ['fileId', 'index'] })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      dbPromise = null
      reject(request.error ?? new Error('Qurilma xotirasi ochilmadi'))
    }
  })
  return dbPromise
}

function promised(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

/** Tranzaksiya to'liq yozilgandagina natija qaytadi */
async function transaction(stores, mode, run) {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode)
    let result
    Promise.resolve(run(tx))
      .then((value) => {
        result = value
      })
      .catch((error) => {
        try {
          tx.abort()
        } catch {
          /* allaqachon tugagan */
        }
        reject(error)
      })
    tx.oncomplete = () => resolve(result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('Yozib boʻlmadi'))
  })
}

function chunkRange(fileId) {
  return IDBKeyRange.bound([fileId, 0], [fileId, Number.MAX_SAFE_INTEGER])
}

export function fileIdOf(reciterId, surahNumber) {
  return `${reciterId}:${surahNumber}`
}

export function getFile(fileId) {
  return transaction(['files'], 'readonly', (tx) => promised(tx.objectStore('files').get(fileId)))
}

export function listFiles() {
  return transaction(['files'], 'readonly', (tx) => promised(tx.objectStore('files').getAll()))
}

export function getTimings(fileId) {
  return transaction(['timings'], 'readonly', (tx) =>
    promised(tx.objectStore('timings').get(fileId)),
  )
}

/** Yangi yuklash: jadval avval yoziladi, mp3 bo'laklari undan keyin */
export function startFile(record, timings) {
  return transaction(['files', 'timings', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('chunks').delete(chunkRange(record.id))
    tx.objectStore('timings').put(timings, record.id)
    tx.objectStore('files').put(record)
  })
}

export function putFile(record) {
  return transaction(['files'], 'readwrite', (tx) => {
    tx.objectStore('files').put(record)
  })
}

/** Server faylni boshidan qaytarsa, eski bo'laklar tashlanadi */
export function clearChunks(record) {
  return transaction(['files', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('chunks').delete(chunkRange(record.id))
    tx.objectStore('files').put(record)
  })
}

/** Bo'lak va yangilangan yozuv birga saqlanadi */
export function appendChunk(record, index, blob) {
  return transaction(['files', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('chunks').put({ fileId: record.id, index, blob })
    tx.objectStore('files').put(record)
  })
}

/** Sura mp3 si yaxlit Blob ko'rinishida */
export async function readAudioBlob(fileId) {
  const chunks = await transaction(['chunks'], 'readonly', (tx) =>
    promised(tx.objectStore('chunks').getAll(chunkRange(fileId))),
  )
  chunks.sort((a, b) => a.index - b.index)
  return new Blob(
    chunks.map((chunk) => chunk.blob),
    { type: 'audio/mpeg' },
  )
}

export function deleteFile(fileId) {
  return transaction(['files', 'timings', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('chunks').delete(chunkRange(fileId))
    tx.objectStore('timings').delete(fileId)
    tx.objectStore('files').delete(fileId)
  })
}

export function deleteAllFiles() {
  return transaction(['files', 'timings', 'chunks'], 'readwrite', (tx) => {
    tx.objectStore('chunks').clear()
    tx.objectStore('timings').clear()
    tx.objectStore('files').clear()
  })
}

/**
 * Brauzerdan xotirani "doimiy" deb belgilashni so'raymiz — aks holda disk to'lganda brauzer
 * saytning ma'lumotini o'zi tozalab yuborishi mumkin. Rad etilsa ham yuklash davom etadi.
 */
export async function requestPersistentStorage() {
  try {
    if (navigator.storage?.persisted && !(await navigator.storage.persisted())) {
      await navigator.storage.persist?.()
    }
  } catch {
    /* qo'llab-quvvatlanmaydi */
  }
}
