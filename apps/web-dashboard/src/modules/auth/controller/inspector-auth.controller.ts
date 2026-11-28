"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AccountDisabledError, InvalidCredentialsError } from "../model/auth.model";
import { SessionRepository } from "../repository/session.repository";
import { AuthService } from "../service/auth.service";

const authService = new AuthService();

/** Sign-in for the inspector console (/inspector/login). Only active Public Health Inspectors get in. */
export async function inspectorLoginAction(formData: FormData) {
  const email = String(formData.get("email") ?? "");
  const password = String(formData.get("password") ?? "");

  try {
    await authService.login({ email, password });
  } catch (error) {
    if (error instanceof InvalidCredentialsError) redirect("/inspector/login?error=invalid");
    if (error instanceof AccountDisabledError) redirect("/inspector/login?error=disabled");
    console.error("[auth] inspector sign-in failed:", error);
    redirect("/inspector/login?error=unavailable");
  }

  const session = await new SessionRepository().getSession();
  if (!session || session.disabled || session.role !== "phi") {
    await authService.logout();
    redirect(session?.disabled ? "/inspector/login?error=disabled" : "/inspector/login?error=not_inspector");
  }

  revalidatePath("/", "layout");
  redirect("/inspector");
}

export async function inspectorLogoutAction() {
  await authService.logout();
  revalidatePath("/", "layout");
  redirect("/inspector/login");
}
