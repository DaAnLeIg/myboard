"use client";

import { Globe } from "lucide-react";
import { useId, useState } from "react";
import { useLocale } from "../contexts/LocaleContext";
import { LOCALE_ENDONYMS, LOCALE_ORDER, BCP47_BY_LOCALE, IS_UI_RTL } from "../lib/locale-config";
import { cn } from "../utils/cn";
import { Popover, PopoverTrigger, PopoverContent } from "./ui/popover";

type LanguagePickerProps = {
  className: string;
  labelAria: string;
  labelTitle: string;
  dark: boolean;
  ivory: boolean;
};

export function LanguagePicker({className,labelAria,labelTitle,dark,ivory}:LanguagePickerProps) {
  const {locale,setLocale,t,isUiRtl}=useLocale();
  const [open,setOpen]=useState(false);
  const listId=useId();
  return (
    <div className="relative shrink-0">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className={className} title={labelTitle}
            aria-label={labelAria} aria-haspopup="listbox" aria-expanded={open} aria-controls={listId}>
            <Globe className="h-4 w-4" strokeWidth={1.75} aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent align={isUiRtl?"end":"start"} side="bottom" sideOffset={6} collisionPadding={8}
          dir={isUiRtl?"rtl":"ltr"} className={cn(
            "z-[150] w-56 max-w-[calc(100vw-16px)] max-h-[min(60dvh,22rem,var(--radix-popover-content-available-height))] overflow-y-auto rounded-xl p-1 shadow-lg",
            dark?"border-zinc-600 bg-zinc-900/98 text-zinc-100":ivory?"border-stone-300/90 bg-[#f5f1e6] text-stone-900":"border-zinc-200 bg-white/98 text-zinc-900"
          )}>
          <ul id={listId} role="listbox" aria-label={t("locale.title")} className="m-0 list-none p-0">
            {LOCALE_ORDER.map(l=>(
              <li key={l} role="presentation">
                <button type="button" role="option" aria-selected={l===locale}
                  lang={BCP47_BY_LOCALE[l]} dir={IS_UI_RTL[l]?"rtl":"ltr"}
                  className={cn("w-full rounded-lg px-2.5 py-2 text-start text-sm transition",
                    l===locale?(dark?"bg-zinc-700 text-zinc-50":ivory?"bg-[#e4dcc8] text-stone-900":"bg-zinc-200 text-zinc-900"):
                    dark?"text-zinc-200 hover:bg-zinc-800":ivory?"text-stone-800 hover:bg-[#ebe4d2]":"text-zinc-800 hover:bg-zinc-50")}
                  onClick={()=>{setLocale(l);setOpen(false);}}>
                  {LOCALE_ENDONYMS[l]}
                </button>
              </li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  );
}
