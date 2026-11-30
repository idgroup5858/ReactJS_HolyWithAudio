import { createStore, useStore } from './store.js'

/**
 * Sozlamalarda tanlanadigan qorilar — Android nusxasidagi ro'yxatning aynan o'zi.
 *
 * Ro'yxat qo'lda emas, tekshiruv orqali tuzilgan (2026-11): har bir qori uchun
 * 114 suraning hammasida
 *   — API vaqt jadvalini qaytaradi va undagi oyatlar soni suradagi oyatlar soniga teng;
 *   — mp3 fayl haqiqatan mavjud.
 * Shartlardan biri bitta surada bajarilmasa ham qori kiritilmagan:
 *   168 (Minshawiy, bolalar bilan) — 33-surada 73 oyatdan faqat 22 tasining vaqti bor;
 *   173 (Afasiy, "streaming") — 7-qorining past sifatli nusxasi.
 */
export const RECITERS = [
  { id: 7, name: 'Mishari al-Afasiy', style: 'Murattal' },
  { id: 2, name: 'Abdulbosit Abdussamad', style: 'Murattal' },
  { id: 1, name: 'Abdulbosit Abdussamad', style: 'Mujawwad' },
  { id: 3, name: 'Abdurrahmon as-Sudays', style: 'Murattal' },
  { id: 4, name: 'Abu Bakr ash-Shotiriy', style: 'Murattal' },
  { id: 5, name: 'Hani ar-Rifoiy', style: 'Murattal' },
  { id: 6, name: 'Xalil al-Husariy', style: 'Murattal' },
  { id: 12, name: 'Xalil al-Husariy', style: 'Muallim' },
  { id: 9, name: 'Siddiq al-Minshawiy', style: 'Murattal' },
  { id: 10, name: 'Saud ash-Shuraym', style: 'Murattal' },
  { id: 97, name: 'Yosir ad-Dusariy', style: 'Murattal' },
  { id: 161, name: 'Xalifa at-Tunayjiy', style: 'Murattal' },
]

export const DEFAULT_RECITER_ID = RECITERS[0].id

const KEY = 'audio-reciter'

export function reciterById(id) {
  return RECITERS.find((reciter) => reciter.id === id) ?? RECITERS[0]
}

export function reciterLabel(reciter) {
  return `${reciter.name} · ${reciter.style}`
}

/* Saqlangan qori ro'yxatdan chiqarilgan bo'lsa, standart qoriga qaytiladi */
function readReciter() {
  try {
    const id = Number(localStorage.getItem(KEY))
    return RECITERS.some((reciter) => reciter.id === id) ? id : DEFAULT_RECITER_ID
  } catch {
    return DEFAULT_RECITER_ID
  }
}

export const reciterStore = createStore(readReciter())

export function setReciter(id) {
  if (!RECITERS.some((reciter) => reciter.id === id)) return
  try {
    localStorage.setItem(KEY, String(id))
  } catch {
    /* private rejim — faqat shu seans uchun */
  }
  reciterStore.set(id)
}

export function useReciterId() {
  return useStore(reciterStore)
}
