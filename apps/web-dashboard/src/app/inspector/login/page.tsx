import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { inspectorLoginMessage } from "@/modules/auth/model/auth.model";
import { signInNotice } from "@/modules/auth/model/password-reset.model";
import InspectorLoginView from "@/modules/auth/view/InspectorLoginView";
import { getInspectorSession } from "@/modules/inspector/controller/inspector.query";

export const metadata: Metadata = {
  title: "Sign in",
};

export default async function InspectorLoginPage({ searchParams }: PageProps<"/inspector/login">) {
  if (await getInspectorSession()) {
    redirect("/inspector");
  }
  const { error, notice } = await searchParams;
  return <InspectorLoginView error={inspectorLoginMessage(error)} notice={signInNotice(notice)} />;
}
