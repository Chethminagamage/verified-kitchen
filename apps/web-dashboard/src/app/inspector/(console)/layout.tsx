import type { ReactNode } from "react";
import { redirect } from "next/navigation";

import { getCurrentSession } from "@/modules/auth/controller/auth.query";
import InspectorShell from "@/modules/inspector/view/InspectorShell";
import StaffOnly from "@/shared/components/feedback/StaffOnly";

export default async function InspectorConsoleLayout({ children }: { children: ReactNode }) {
  const session = await getCurrentSession();
  if (!session) {
    redirect("/inspector/login");
  }
  if (session.disabled) {
    return <StaffOnly email={session.email} reason="disabled" />;
  }
  if (session.role !== "phi") {
    return <StaffOnly email={session.email} reason="not_inspector" />;
  }
  return <InspectorShell session={session}>{children}</InspectorShell>;
}
