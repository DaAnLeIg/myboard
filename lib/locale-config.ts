/**
 * BCP-47 / language ids used in MyBoard. "es-AR" is Argentine Spanish.
 * "hi" — Hindi (India) Devanagari keyboard / script.
 */
export type AppLocale = "ru" | "en" | "cs" | "es-AR" | "hu" | "de" | "hi" | "ar" | "he" | "zh" | "ja";

export const LOCALE_ORDER: AppLocale[] = ["en", "he", "ru", "ar", "zh", "ja", "cs", "es-AR", "hu", "de", "hi"];

/** Название языка на самом языке (для списка в переключателе). */
export const LOCALE_ENDONYMS: Record<AppLocale, string> = {
  ru: "Русский",
  en: "English",
  cs: "Čeština",
  "es-AR": "Español (Argentina)",
  hu: "Magyar",
  de: "Deutsch",
  hi: "हिन्दी",
  ar: "العربية",
  he: "עברית",
  zh: "简体中文",
  ja: "日本語",
};

export const BCP47_BY_LOCALE: Record<AppLocale, string> = {
  ru: "ru",
  en: "en",
  cs: "cs",
  "es-AR": "es-AR",
  hu: "hu",
  de: "de",
  hi: "hi",
  ar: "ar",
  he: "he",
  zh: "zh-CN",
  ja: "ja",
};

export const IS_UI_RTL: Record<AppLocale, boolean> = {
  ru: false,
  en: false,
  cs: false,
  "es-AR": false,
  hu: false,
  de: false,
  hi: false,
  ar: true,
  he: true,
  zh: false,
  ja: false,
};

export const IS_TEXT_RTL: Record<AppLocale, boolean> = IS_UI_RTL;

export const LOCALE_STORAGE_KEY = "myboard-locale";

export function isAppLocale(s: string | null | undefined): s is AppLocale {
  if (!s) {
    return false;
  }
  return (LOCALE_ORDER as string[]).includes(s);
}
