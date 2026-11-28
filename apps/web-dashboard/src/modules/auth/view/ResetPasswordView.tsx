"use client";

import { KeyRound, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useActionState } from "react";

import { setNewPasswordAction } from "../controller/password-reset.actions";
import { forgotPathFor, loginPathFor, RESET_MESSAGES, type ResetOrigin, type ResetState } from "../model/password-reset.model";
import { PASSWORD_MIN_LENGTH } from "../model/setup.model";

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

/** Choose a new password after opening the reset link (`email` is the account it signed in). */
export default function ResetPasswordView({ origin, email }: { origin: ResetOrigin; email: string | null }) {
  const [state, action, pending] = useActionState<ResetState, FormData>(setNewPasswordAction, null);
  const back = (
    <Link href={loginPathFor(origin)} className={authBackLinkClass}>
      Back to sign in
    </Link>
  );

  if (!email) {
    return (
      <AuthShell footer={back} admin={origin === "admin"} inspector={origin === "inspector"}>
        <h1 className={authTitleClass}>Link expired</h1>
        <p className={`mt-2 ${authTextClass}`}>{RESET_MESSAGES.expired}</p>
        <Link
          href={forgotPathFor(origin)}
          className={`mt-6 ${authButtonClass}`}
        >
          Send a new link
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell footer={back} admin={origin === "admin"} inspector={origin === "inspector"}>
      <AuthEyebrow>{origin === "admin" ? "Admin Console" : origin === "inspector" ? "Inspector Console" : "Kitchen console"}</AuthEyebrow>
      <h1 className={`mt-2 ${authTitleClass}`}>Choose a new password</h1>
      <p className={`mt-2 ${authTextClass}`}>
        For <span className={authStrongClass}>{email}</span>. You will then sign in with it.
      </p>

      <form action={action} className="mt-6 space-y-5">
        <input type="hidden" name="from" value={origin} />
        {state && <AuthAlert>{state.message}</AuthAlert>}
        {(["password", "confirm"] as const).map((name) => (
          <div key={name}>
            <label htmlFor={name} className={authLabelClass}>
              {name === "password" ? "New password" : "Repeat the password"}
            </label>
            <div className="relative mt-2">
              <KeyRound className={authIconClass} />
              <input
                id={name}
                name={name}
                type="password"
                required
                minLength={PASSWORD_MIN_LENGTH}
                autoComplete="new-password"
                aria-describedby={name === "password" ? "password-hint" : undefined}
                className={authInputClass}
              />
            </div>
            {name === "password" && (
              <p id="password-hint" className="mt-1.5 text-xs text-slate-500">
                At least {PASSWORD_MIN_LENGTH} characters. A short sentence is easy to remember and hard to guess.
              </p>
            )}
          </div>
        ))}
        <button
          type="submit"
          disabled={pending}
          className={authButtonClass}
        >
          {pending && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />}
          {pending ? "Saving…" : "Save new password"}
        </button>
      </form>
    </AuthShell>
  );
}
