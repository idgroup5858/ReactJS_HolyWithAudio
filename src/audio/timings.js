import { loadMushafPage } from '../lib/mushaf.js'
import { surahPageRange } from '../lib/xatm.js'

/*
 * Sura audiosining vaqt jadvali.
 *
 * API'dagi segments — har biri [so'z_raqami, boshlanish_ms, tugash_ms] ko'rinishida. Ammo ba'zi
 * yozuvlarda tugash vaqti tushib qolgan (massiv ikki elementli) yoki faqat so'z raqami qolgan
 * ([1]) — bir elementlilari tashlanadi, tugashi yo'qlarida tugash vaqti keyingi so'zning
 * boshlanishidan tiklanadi.
 *
 * Vaqtlar ko'p qorilarda butun son emas, "2300.0" yoki "16219.999999999998" ko'rinishida keladi —
 * shuning uchun yaxlitlanadi.
 */

/** API vaqtini millisekundga: 16219.999999999998 → 16220 */
const toMillis = (value) => Math.round(Number(value) || 0)

/**
 * Mushaf betlaridagi so'zlar soni — har bir oyat uchun. So'z raqamlari xuddi shu tartibda
 * sanaladi (oyat ichida 1 dan, oyat raqami belgisi hisobga kirmaydi), shuning uchun audio
 * jadvalidagi so'z raqami mushafdagi so'zga to'g'ridan-to'g'ri mos keladi.
 */
export async function glyphWordCounts(surahNumber) {
  const range = surahPageRange(surahNumber)
  if (!range) return {}
  const pages = []
  for (let page = range[0]; page <= range[1]; page += 1) pages.push(page)
  const loaded = await Promise.all(pages.map((page) => loadMushafPage(page).catch(() => null)))

  const counts = {}
  for (const page of loaded) {
    for (const line of page?.lines ?? []) {
      for (const word of line.words) {
        if (word.charType === 'end' || word.surahNumber !== surahNumber) continue
        counts[word.ayahNumber] = (counts[word.ayahNumber] ?? 0) + 1
      }
    }
  }
  return counts
}

/**
 * Audio jadvali so'zlarni mushaf bilan bir xil raqamlaganmi. Ba'zi oyatlarda jadvalda bitta
 * so'zning vaqti tushib qolgan (masalan Baqara 212 da 18-so'z) — raqamlash baribir mos, faqat
 * o'sha so'z yonmaydi. Raqam mushafdagi so'zlar sonidan oshsa esa (Kahf 60) raqamlash boshqacha:
 * bunda noto'g'ri so'z yonmasligi uchun faqat oyat darajasida yonadi.
 */
function wordsMatchMushaf(positions, expected) {
  return (
    expected != null &&
    positions.length > 0 &&
    positions.every((position) => position >= 1 && position <= expected)
  )
}

/** API javobini qurilmada saqlanadigan ixcham ko'rinishga o'tkazadi */
export function buildStoredTimings(surahNumber, reciterId, file, counts) {
  const ayahs = []
  for (const stamp of file.timestamps) {
    const ayah = Number(String(stamp.verse_key ?? '').split(':')[1])
    if (!ayah) continue

    const valid = (stamp.segments ?? [])
      .filter((segment) => Array.isArray(segment) && segment.length >= 2)
      .map((segment) => segment.map(toMillis))
    const ayahEnd = toMillis(stamp.timestamp_to)

    /* Tekislangan uchlik: [raqam, boshlanish, tugash, raqam, ...] */
    const words = []
    valid.forEach((segment, index) => {
      const start = segment[1]
      const end = segment[2] ?? valid[index + 1]?.[1] ?? ayahEnd
      /* Ba'zi yozuvlarda tugash boshlanishdan oldin turadi — so'z yonmay qolmasin */
      words.push(segment[0], start, Math.max(end, start + 1))
    })

    ayahs.push({
      ayah,
      from: toMillis(stamp.timestamp_from),
      to: ayahEnd,
      reliable: wordsMatchMushaf(
        valid.map((segment) => segment[0]),
        counts[ayah],
      ),
      words,
    })
  }
  return { surahNumber, reciterId, audioUrl: file.audio_url, ayahs }
}

/**
 * Saqlangan jadvalni ijro uchun tayyorlaydi. Ishonchlilik har safar qayta baholanadi —
 * mushaf ma'lumoti yangilangan bo'lsa ham to'g'ri natija beradi.
 */
export function toSurahAudio(stored, counts) {
  const timings = stored.ayahs.map((item) => {
    const words = []
    for (let index = 0; index + 2 < item.words.length; index += 3) {
      words.push({
        position: item.words[index],
        start: item.words[index + 1],
        end: item.words[index + 2],
      })
    }
    const expected = counts[item.ayah]
    return {
      ayah: item.ayah,
      verseKey: `${stored.surahNumber}:${item.ayah}`,
      start: item.from,
      end: item.to,
      words,
      wordsReliable:
        expected != null
          ? wordsMatchMushaf(
              words.map((word) => word.position),
              expected,
            )
          : item.reliable,
    }
  })
  return {
    surahNumber: stored.surahNumber,
    reciterId: stored.reciterId,
    timings,
    byAyah: new Map(timings.map((timing) => [timing.ayah, timing])),
  }
}

/** Berilgan vaqtda qaysi oyat o'qilayotgani */
export function ayahAt(audio, positionMs) {
  return (
    audio?.timings.find((timing) => positionMs >= timing.start && positionMs < timing.end) ?? null
  )
}

/** Berilgan vaqtda qaysi so'z o'qilayotgani; jadval mushafga mos kelmasa null */
export function wordAt(timing, positionMs) {
  if (!timing?.wordsReliable) return null
  const word = timing.words.find((item) => positionMs >= item.start && positionMs < item.end)
  return word?.position ?? null
}

/**
 * Mushaf betidagi so'zlarga oyat ichidagi tartib raqamini beradi (oyat raqami belgisi — 0).
 * Madina mushafida oyat betdan betga o'tmaydi, shuning uchun bet ichida sanash yetarli.
 */
export function numberMushafWords(page) {
  const counters = new Map()
  return {
    ...page,
    lines: page.lines.map((line) => ({
      ...line,
      words: line.words.map((word) => {
        if (word.charType === 'end') return { ...word, wordNumber: 0 }
        const key = `${word.surahNumber}:${word.ayahNumber}`
        const number = (counters.get(key) ?? 0) + 1
        counters.set(key, number)
        return { ...word, wordNumber: number }
      }),
    })),
  }
}
