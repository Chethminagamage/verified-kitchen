import type { ReactNode } from "react";

import { BrandLogo } from "@/shared/components/ui/Brand";

/*
 * Shared styles of the account pages. On the admin pages (`admin:`) the
 * button and the accent text use deeper amber, which reads better on white.
 */
export const authTitleClass = "text-2xl font-bold tracking-tight text-slate-950";
export const authTextClass = "text-sm leading-6 text-slate-500 admin:text-slate-600";
export const authStrongClass = "font-medium text-slate-700";
export const authLabelClass = "text-sm font-medium text-slate-700 admin:text-slate-800";
export const authIconClass = "pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 admin:text-slate-500";
export const authInputClass = [
  "h-12 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-4 text-sm text-slate-900 outline-none transition",
  "placeholder:text-slate-400 focus:border-accent-500 focus:ring-2 focus:ring-accent-500/20",
  "admin:border-slate-300 admin:placeholder:text-slate-500 admin:focus:border-accent-600 admin:focus:ring-accent-600/20",
].join(" ");
export const authButtonClass = [
  "flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-accent-500 px-4 text-sm font-semibold text-on-accent transition",
  "hover:bg-accent-600 disabled:cursor-not-allowed disabled:opacity-70",
  "admin:bg-accent-700 admin:text-white admin:hover:bg-accent-800",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 focus-visible:ring-offset-2",
].join(" ");
export const authLinkClass = "font-medium text-accent-700 hover:text-accent-800 hover:underline admin:text-accent-800 admin:hover:text-accent-900";
export const authBackLinkClass = "font-medium text-zinc-700 hover:text-zinc-950";

/**
 * Frame of the account pages (admin sign-in, forgot password, new password,
 * invitation set-up): the logo and a white card on a soft ash background, so
 * the page is calm rather than glaring white.
 */
export default function AuthShell({
  children,
  footer,
  admin = false,
  inspector = false,
}: {
  children: ReactNode;
  footer?: ReactNode;
  /** Admin pages use the admin console's amber accent. */
  admin?: boolean;
  /** Inspector pages use the inspector console's blue accent. */
  inspector?: boolean;
}) {
  return (
    <main data-console={admin ? "admin" : inspector ? "inspector" : undefined} className="flex min-h-screen items-center justify-center bg-zinc-200 p-6">
      <div className="w-full max-w-md">
        <div className="mb-8 flex justify-center">
          <BrandLogo tone="light" height={60} />
        </div>
        <section className="rounded-2xl border border-zinc-300/80 bg-white p-8 shadow-lg shadow-zinc-900/5">
          {children}
        </section>
        {footer && <div className="mt-6 text-center text-xs text-zinc-600">{footer}</div>}
      </div>
    </main>
  );
}

/** Small label above an account page's title. */
export function AuthEyebrow({ children }: { children: ReactNode }) {
  return <p className="text-sm font-medium text-accent-700 admin:font-semibold admin:text-accent-800">{children}</p>;
}

/** Error banner inside an account card. */
export function AuthAlert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
      {children}
    </p>
  );
}

/** Success banner inside an account card. */
export function AuthNotice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
      {children}
    </p>
  );
}
