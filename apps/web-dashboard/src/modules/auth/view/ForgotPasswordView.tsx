"use client";

import { LoaderCircle, Mail, MailCheck } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";

import { requestPasswordResetAction } from "../controller/password-reset.actions";
import { loginPathFor, RESET_MESSAGES, type ForgotState, type ResetOrigin } from "../model/password-reset.model";

import AuthShell, {
  AuthAlert,
  authBackLinkClass,
  authButtonClass,
  AuthEyebrow,
  authIconClass,
  authInputClass,
  authLabelClass,
  authStrongClass,
  authTextClass,
  authTitleClass,
} from "./components/AuthShell";

/** Ask for a password-reset link by email. */
export default function ForgotPasswordView({ origin, expired }: { origin: ResetOrigin; expired: boolean }) {
  const [state, action, pending] = useActionState<ForgotState, FormData>(requestPasswordResetAction, null);
  const back = (
    <Link href={loginPathFor(origin)} className={authBackLinkClass}>
      Back to sign in
    </Link>
  );

  if (state?.sent) {
    return (
      <AuthShell footer={back} admin={origin === "admin"} inspector={origin === "inspector"}>
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-50">
          <MailCheck className="h-6 w-6 text-accent-700" aria-hidden />
        </div>
        <h1 className={`mt-4 ${authTitleClass}`}>Check your email</h1>
        <p className={`mt-2 ${authTextClass}`}>{RESET_MESSAGES.sent}</p>
        <p className={`mt-3 ${authTextClass}`}>
          Open the link <strong className={authStrongClass}>in this browser</strong> within an hour. If
          nothing arrives, check your spam folder.
        </p>
      </AuthShell>
    );
  }

  return (
    <AuthShell footer={back} admin={origin === "admin"} inspector={origin === "inspector"}>
      <AuthEyebrow>{origin === "admin" ? "Admin Console" : origin === "inspector" ? "Inspector Console" : "Kitchen console"}</AuthEyebrow>
      <h1 className={`mt-2 ${authTitleClass}`}>Forgot your password?</h1>
      <p className={`mt-2 ${authTextClass}`}>
        Enter the email you sign in with and we will send you a link to choose a new password.
      </p>

      <form action={action} className="mt-6 space-y-5" noValidate>
        <input type="hidden" name="from" value={origin} />
        {expired && !state && <AuthAlert>{RESET_MESSAGES.expired}</AuthAlert>}
        {state && !state.sent && <AuthAlert>{state.message}</AuthAlert>}
        <div>
          <label htmlFor="email" className={authLabelClass}>
            Email address
          </label>
          <div className="relative mt-2">
            <Mail className={authIconClass} />
            <input
              id="email"
              name="email"
              type="email"
              required
              autoComplete="email"
              autoFocus
              className={authInputClass}
            />
          </div>
        </div>
        <button
          type="submit"
          disabled={pending}
          className={authButtonClass}
        >
          {pending && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />}
          {pending ? "Sending…" : "Send reset link"}
        </button>
      </form>
    </AuthShell>
  );
}
