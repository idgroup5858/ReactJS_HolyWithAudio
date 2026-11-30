/**
 * Qiroat internetdan olinadi: avval oyat va so'z vaqtlari jadvali, so'ng suraning yaxlit mp3 fayli.
 *
 * Har ikkalasi uchun zaxira manzil bor. Ba'zi tarmoqlarda (provayder yoki Wi-Fi filtri)
 * api.quran.com va download.quranicaudio.com ochilmaydi, lekin xuddi o'sha ma'lumot
 * api.qurancdn.com va BunnyCDN manzilida turadi — birinchisi ishlamasa, keyingisi sinab
 * ko'riladi va ishlagani eslab qolinadi.
 *
 * Brauzer uchun tartib Android nusxasidan farq qiladi: CDN manzillari birinchi turadi, chunki
 * ularning brauzerga ruxsati (CORS — Access-Control-Allow-Origin: *) tekshirilgan (2026-11-30).
 *
 * Yuklash uzilib qolsa, qaytadan boshlanmaydi — server Range so'rovlarini qo'llab-quvvatlaydi,
 * shuning uchun saqlangan qismdan keyingi baytlar so'raladi.
 */

const API_BASES = ['https://api.qurancdn.com/api/v4', 'https://api.quran.com/api/v4']

const PRIMARY_AUDIO_HOST = 'https://download.quranicaudio.com/'
const AUDIO_HOSTS = ['https://download-quranicaudio-com.b-cdn.net/', PRIMARY_AUDIO_HOST]

const API_INDEX_KEY = 'audio-api-host'
const AUDIO_INDEX_KEY = 'audio-file-host'

function readIndex(key, size) {
  try {
    const value = Number(localStorage.getItem(key))
    return Number.isInteger(value) && value >= 0 && value < size ? value : 0
  } catch {
    return 0
  }
}

function writeIndex(key, value) {
  try {
    localStorage.setItem(key, String(value))
  } catch {
    /* eslab qolinmasa ham ishlayveradi */
  }
}

/** Oxirgi marta ishlagan manzillar — keyingi so'rov shundan boshlanadi */
let apiIndex = readIndex(API_INDEX_KEY, API_BASES.length)
let audioIndex = readIndex(AUDIO_INDEX_KEY, AUDIO_HOSTS.length)

/** Ma'lumot keldi-yu, lekin sura yo'q — boshqa manzil ham shuni aytadi */
class NotFoundError extends Error {}

function isAbort(error) {
  return error?.name === 'AbortError'
}

/** Foydalanuvchiga tushunarli xato matni */
function describe(error) {
  if (isAbort(error) || error instanceof NotFoundError) return error
  /* fetch tarmoq xatosida TypeError tashlaydi (manzil ochilmadi, CORS, internet yo'q) */
  if (error instanceof TypeError) {
    return new Error('Internet aloqasi yoʻq yoki qiroat serveri ochilmadi')
  }
  return new Error(error?.message || 'Qiroat maʼlumoti olinmadi')
}

/**
 * Sura audiosi haqidagi ma'lumot: havola va vaqt jadvali (`audio_file`).
 * Hech bir manzil javob bermasa, sababi bilan xato tashlaydi.
 */
export async function chapterAudio(reciterId, surahNumber, signal) {
  let lastError = null
  for (let offset = 0; offset < API_BASES.length; offset += 1) {
    const index = (apiIndex + offset) % API_BASES.length
    const url = `${API_BASES[index]}/chapter_recitations/${reciterId}/${surahNumber}?segments=true`
    try {
      const response = await fetch(url, { signal })
      if (!response.ok) throw new Error(`Server javobi: ${response.status}`)
      const file = (await response.json())?.audio_file
      if (!file?.audio_url || !Array.isArray(file.timestamps) || file.timestamps.length === 0) {
        throw new NotFoundError(`Bu qorida ${surahNumber}-sura qiroati topilmadi`)
      }
      if (apiIndex !== index) {
        apiIndex = index
        writeIndex(API_INDEX_KEY, index)
      }
      return file
    } catch (error) {
      if (isAbort(error)) throw error
      lastError = error
      if (error instanceof NotFoundError) break
    }
  }
  throw describe(lastError)
}

/** Asl havoladagi xostni har bir zaxira xost bilan almashtirib, sinash tartibida beradi */
function audioCandidates(audioUrl) {
  if (!audioUrl.startsWith(PRIMARY_AUDIO_HOST)) return [{ url: audioUrl, index: null }]
  const path = audioUrl.slice(PRIMARY_AUDIO_HOST.length)
  return AUDIO_HOSTS.map((_, offset) => {
    const index = (audioIndex + offset) % AUDIO_HOSTS.length
    return { url: AUDIO_HOSTS[index] + path, index }
  })
}

function rememberAudioHost(index) {
  if (index === null || index === audioIndex) return
  audioIndex = index
  writeIndex(AUDIO_INDEX_KEY, index)
}

/**
 * Faylning haqiqiy hajmi. API ba'zi qorilar uchun 0 yoki noto'g'ri hajm qaytargani sababli
 * hajm sarlavhadan (Content-Length) so'raladi.
 */
export async function sizeOf(audioUrl, signal) {
  for (const { url, index } of audioCandidates(audioUrl)) {
    try {
      const response = await fetch(url, { method: 'HEAD', signal, cache: 'no-store' })
      const size = Number(response.headers.get('Content-Length'))
      if (response.ok && size > 0) {
        rememberAudioHost(index)
        return size
      }
    } catch (error) {
      if (isAbort(error)) throw error
    }
  }
  return null
}

/**
 * Mp3 oqimini ochadi. `offset` > 0 bo'lsa, faylning shu baytidan keyingi qismi so'raladi.
 *   { complete: true }               — fayl allaqachon to'liq yuklangan (416)
 *   { response, start, total }       — `start` dan boshlanadigan oqim; server boshidan
 *                                      qaytargan bo'lsa (200) `start` 0 bo'ladi
 * Asosiy manzil ochilmasa, zaxira manzildan olinadi.
 */
export async function openAudioStream(audioUrl, offset, signal) {
  let lastError = null
  for (const { url, index } of audioCandidates(audioUrl)) {
    try {
      const headers = offset > 0 ? { Range: `bytes=${offset}-` } : undefined
      const response = await fetch(url, { headers, signal, cache: 'no-store' })
      if (response.status === 416 && offset > 0) {
        rememberAudioHost(index)
        return { complete: true }
      }
      if (!response.ok || !response.body) throw new Error(`Server javobi: ${response.status}`)
      /* 206 — davomi berildi, 200 — server boshidan qaytardi */
      const start = response.status === 206 ? offset : 0
      const length = Number(response.headers.get('Content-Length'))
      rememberAudioHost(index)
      return { response, start, total: length > 0 ? start + length : null }
    } catch (error) {
      if (isAbort(error)) throw error
      lastError = error
    }
  }
  throw describe(lastError)
}

export { isAbort }
