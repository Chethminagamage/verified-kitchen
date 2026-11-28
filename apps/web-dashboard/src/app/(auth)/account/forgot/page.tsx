import type { Metadata } from "next";

import { parseResetOrigin } from "@/modules/auth/model/password-reset.model";
import ForgotPasswordView from "@/modules/auth/view/ForgotPasswordView";

export const metadata: Metadata = {
  title: "Forgot password",
  robots: { index: false, follow: false },
};

export default async function ForgotPasswordPage({ searchParams }: PageProps<"/account/forgot">) {
  const { from, error } = await searchParams;
  return <ForgotPasswordView origin={parseResetOrigin(from)} expired={error === "expired"} />;
}
