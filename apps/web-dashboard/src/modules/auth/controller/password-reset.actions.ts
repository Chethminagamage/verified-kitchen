"use server";

import { redirect } from "next/navigation";

import { siteUrl } from "@/config/server-env";
import { createClient } from "@/infrastructure/supabase/server";

import {
  loginPathFor,
  PASSWORD_CHANGED_NOTICE,
  parseResetEmail,
  parseResetOrigin,
  resetCallbackUrl,
  RESET_MESSAGES,
  type ForgotState,
  type ResetState,
} from "../model/password-reset.model";
import { passwordProblem } from "../model/setup.model";

/** Sends a password-reset email (fields: email, from). Never reveals whether the account exists. */
export async function requestPasswordResetAction(_previous: ForgotState, formData: FormData): Promise<ForgotState> {
  const email = parseResetEmail(formData.get("email"));
  if (!email) return { sent: false, message: RESET_MESSAGES.invalidEmail };
  const origin = parseResetOrigin(formData.get("from"));

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: resetCallbackUrl(siteUrl(), origin),
  });
  if (error) {
    if (error.status === 429 || error.code === "over_email_send_rate_limit") {
      return { sent: false, message: RESET_MESSAGES.tooMany };
    }
    // An unknown address is not an error worth showing (and must not be revealed).
    if (error.code !== "user_not_found") {
      console.error("[auth] password reset email failed:", error.code, error.status);
      return { sent: false, message: RESET_MESSAGES.unavailable };
    }
  }
  return { sent: true, email };
}

/** Saves the new password for the account the reset link signed in (fields: password, confirm, from). */
export async function setNewPasswordAction(_previous: ResetState, formData: FormData): Promise<ResetState> {
  const origin = parseResetOrigin(formData.get("from"));
  const password = String(formData.get("password") ?? "");
  const problem = passwordProblem(password, String(formData.get("confirm") ?? ""));
  if (problem) return { message: problem };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { message: RESET_MESSAGES.expired };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    if (error.code === "same_password") return { message: "Choose a password you have not used before." };
    if (error.code === "weak_password") return { message: "That password is too weak. Choose a longer, less common one." };
    return { message: "The password could not be saved. Please try again." };
  }

  // Sign in again with the new password: this also starts a fresh, normal session
  // (and the admin site's shorter one) through the usual sign-in page.
  await supabase.auth.signOut({ scope: "local" });
  redirect(`${loginPathFor(origin)}?notice=${PASSWORD_CHANGED_NOTICE}`);
}
