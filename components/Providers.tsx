"use client";

import { LocaleProvider } from "../contexts/LocaleContext";
import { AppearanceProvider } from "../contexts/AppearanceContext";
import { LibraryModalProvider } from "../contexts/LibraryModalContext";
import { SavedWorksRefreshProvider } from "../contexts/SavedWorksRefreshContext";
import { FamilyBoundary } from "./FamilyBoundary";
import type { ReactNode } from "react";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <LocaleProvider>
      <AppearanceProvider>
        <LibraryModalProvider>
          <SavedWorksRefreshProvider>
            <FamilyBoundary>{children}</FamilyBoundary>
          </SavedWorksRefreshProvider>

        </LibraryModalProvider>
      </AppearanceProvider>
    </LocaleProvider>
  );
}
