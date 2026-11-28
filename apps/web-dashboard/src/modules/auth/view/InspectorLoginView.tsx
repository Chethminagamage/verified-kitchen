import { LockKeyhole, Mail } from "lucide-react";
import Link from "next/link";

import { inspectorLoginAction } from "../controller/inspector-auth.controller";
import { forgotPathFor } from "../model/password-reset.model";

import AuthShell, {
  AuthAlert,
  AuthEyebrow,
  AuthNotice,
  authIconClass,
  authInputClass,
  authLabelClass,
  authLinkClass,
  authTextClass,
  authTitleClass,
} from "./components/AuthShell";
import LoginSubmitButton from "./components/LoginSubmitButton";

interface InspectorLoginViewProps {
  error?: string;
  /** A success message, e.g. after a new password was saved. */
  notice?: string;
}

/** Sign-in page of the inspector console (Public Health Inspectors). */
export default function InspectorLoginView({ error, notice }: InspectorLoginViewProps) {
  return (
    <AuthShell inspector>
      <AuthEyebrow>Inspector Console</AuthEyebrow>
      <h1 className={`mt-2 ${authTitleClass}`}>Sign in</h1>
      <p className={`mt-2 ${authTextClass}`}>For Public Health Inspectors. Your access to kitchen records is logged.</p>

      <div className="mt-6 space-y-3 empty:hidden">
        {notice && <AuthNotice>{notice}</AuthNotice>}
        {error && <AuthAlert>{error}</AuthAlert>}
      </div>

      <form action={inspectorLoginAction} className="mt-6 space-y-5">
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
              autoComplete="username"
              className={authInputClass}
              placeholder="inspector@example.com"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="password" className={authLabelClass}>
              Password
            </label>
            <Link
              href={forgotPathFor("inspector")}
              className={`text-sm ${authLinkClass}`}
            >
              Forgot password?
            </Link>
          </div>
          <div className="relative mt-2">
            <LockKeyhole className={authIconClass} />
            <input
              id="password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              className={authInputClass}
            />
          </div>
        </div>

        <LoginSubmitButton />
      </form>
    </AuthShell>
  );
}
