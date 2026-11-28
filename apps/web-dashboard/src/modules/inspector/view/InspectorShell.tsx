import type { ReactNode } from "react";
import Link from "next/link";
import { CircleUserRound, LogOut } from "lucide-react";

import { inspectorLogoutAction } from "@/modules/auth/controller/inspector-auth.controller";
import type { OperatorSession } from "@/modules/auth/model/session.model";
import { BrandLogo } from "@/shared/components/ui/Brand";

/** Frame of the inspector console: a navy bar with the console's name, then the page. */
export default function InspectorShell({ session, children }: { session: OperatorSession; children: ReactNode }) {
  return (
    // data-console switches the accent colour to blue and the font to the system font.
    <div data-console="inspector" className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-30 border-b border-blue-950 bg-blue-950 text-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-4">
            <Link href="/inspector" aria-label="My kitchens" className="shrink-0">
              <BrandLogo tone="dark" compact height={30} />
            </Link>
            <span className="hidden rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-blue-100 ring-1 ring-white/15 sm:inline">
              PUBLIC HEALTH INSPECTOR
            </span>
            <nav className="hidden md:block">
              <Link href="/inspector" className="rounded-lg px-3 py-2 text-sm font-medium text-blue-100 hover:bg-white/10 hover:text-white">
                My kitchens
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <CircleUserRound className="hidden h-8 w-8 text-blue-200 sm:block" aria-hidden />
            <div className="hidden text-right sm:block">
              <p className="max-w-56 truncate text-sm font-medium">{session.fullName ?? "Inspector"}</p>
              <p className="max-w-56 truncate text-xs text-blue-200">{session.email}</p>
            </div>
            <form action={inspectorLogoutAction}>
              <button
                type="submit"
                title="Sign out"
                aria-label="Sign out"
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/20 text-blue-100 transition hover:bg-white/10 hover:text-white"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">{children}</main>
    </div>
  );
}
