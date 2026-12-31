"use client";
import Link from "next/link";
import {useLocale} from "../../../contexts/LocaleContext";
import {useAppearance} from "../../../contexts/AppearanceContext";
import {getBoardTheme} from "../../../lib/boardTheme";
export default function TermsPage(){
  const {t,isUiRtl}=useLocale(),{appearance}=useAppearance(),{dark,ivory}=getBoardTheme(appearance);
  return <main dir={isUiRtl?"rtl":"ltr"} className={`mx-auto min-h-screen max-w-2xl px-5 py-10 ${dark?"bg-zinc-950 text-zinc-100":ivory?"bg-[#eae5d6] text-stone-800":"bg-white text-zinc-900"}`}>
    <Link href="/" className="text-sm underline">{t("priv.back")}</Link>
    <h1 className="mt-6 text-2xl font-semibold">{t("terms.title")}</h1>
    <div className="mt-6 space-y-5 text-sm leading-relaxed">{[1,2,3,4,5].map(n=><section key={n}><h2 className="mb-1 text-base font-medium">{t(`terms.${n}h`)}</h2><p>{t(`terms.${n}p`)}</p></section>)}</div>
    <Link href="/privacy" className="mt-8 inline-block text-sm underline">{t("priv.title")}</Link>
  </main>;
}
