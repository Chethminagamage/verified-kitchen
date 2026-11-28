import type { Metadata } from "next";

import { createClient } from "@/infrastructure/supabase/server";
import { parseResetOrigin } from "@/modules/auth/model/password-reset.model";
import ResetPasswordView from "@/modules/auth/view/ResetPasswordView";

export const metadata: Metadata = {
  title: "Choose a new password",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/** Reached from the emailed link (via /account/reset/callback, which signed the person in for this). */
export default async function ResetPasswordPage({ searchParams }: PageProps<"/account/reset">) {
  const { from } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return <ResetPasswordView origin={parseResetOrigin(from)} email={user?.email ?? null} />;
}
