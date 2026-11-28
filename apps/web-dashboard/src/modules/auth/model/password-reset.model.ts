/*
 * "Forgot password?" for the two websites (kitchen console and admin site).
 *
 * Flow: the person enters their email -> Supabase emails a reset link ->
 * the link opens /account/reset/callback, which signs them in for this one
 * purpose -> they choose a new password at /account/reset -> they are signed
 * out and sign in again with it. The mobile app has its own reset link (to
 * the app), so the two never clash.
 */

/** Which sign-in page the person came from, and returns to. */
export type ResetOrigin = "staff" | "admin" | "inspector";

export function parseResetOrigin(value: unknown): ResetOrigin {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "admin" || v === "inspector" ? v : "staff";
}

export function loginPathFor(origin: ResetOrigin): string {
  return origin === "admin" ? "/admin/login" : origin === "inspector" ? "/inspector/login" : "/login";
}

export function forgotPathFor(origin: ResetOrigin): string {
  return origin === "staff" ? "/account/forgot" : `/account/forgot?from=${origin}`;
}

/** Where the emailed link lands. Must be allowed in Supabase (Auth -> URL configuration). */
export function resetCallbackUrl(siteOrigin: string, origin: ResetOrigin): string {
  return `${siteOrigin.replace(/\/$/, "")}/account/reset/callback?from=${origin}`;
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/** The email to send a link to, tidied, or null when it does not look like one. */
export function parseResetEmail(raw: unknown): string | null {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return email.length <= 254 && EMAIL.test(email) ? email : null;
}

export type ForgotState = { sent: true; email: string } | { sent: false; message: string } | null;

export type ResetState = { message: string } | null;

export const RESET_MESSAGES = {
  // Same answer whether or not the address has an account (never reveal which).
  sent: "If an account uses this email, we have sent it a link to reset the password.",
  invalidEmail: "Enter the email address you sign in with.",
  tooMany: "Too many attempts. Please wait a few minutes and try again.",
  unavailable: "The link could not be sent right now. Please try again in a moment.",
  expired: "This reset link has expired or was already used. Ask for a new one.",
} as const;

/** Success notice shown on a sign-in page after a new password was saved (code only in the URL). */
export const PASSWORD_CHANGED_NOTICE = "password_changed";

/** The sign-in pages' success notice for a code from the URL (unknown codes show nothing). */
export function signInNotice(code: unknown): string | undefined {
  const value = Array.isArray(code) ? code[0] : code;
  return value === PASSWORD_CHANGED_NOTICE ? "Your password was changed. Sign in with your new password." : undefined;
}
