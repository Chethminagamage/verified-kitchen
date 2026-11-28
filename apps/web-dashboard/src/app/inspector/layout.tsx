import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: {
    default: "Inspector",
    template: "%s | Verified Kitchen Inspector",
  },
  // The inspector console is never listed by search engines.
  robots: { index: false, follow: false },
};

export default function InspectorRootLayout({ children }: { children: ReactNode }) {
  return children;
}
