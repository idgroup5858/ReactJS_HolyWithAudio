import { useSyncExternalStore } from 'react'

/**
 * Juda kichik holat ombori: React tashqarisida (pleyer, yuklash navbati) yashaydi,
 * komponentlar esa `useStore` orqali faqat o'zlariga kerak bo'lgan qismga obuna bo'ladi.
 * Tanlangan qiymat o'zgarmasa komponent qayta chizilmaydi — so'z yonishi butun betni emas,
 * faqat o'sha so'zni yangilaydi.
 */
export function createStore(initial) {
  let state = initial
  const listeners = new Set()

  return {
    get: () => state,
    set(next) {
      const value = typeof next === 'function' ? next(state) : next
      if (Object.is(value, state)) return
      state = value
      listeners.forEach((listener) => listener())
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** `selector` oddiy qiymat (son, satr, mantiqiy) yoki o'zgarmas obyekt qaytarishi kerak */
export function useStore(store, selector = (state) => state) {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()))
}
