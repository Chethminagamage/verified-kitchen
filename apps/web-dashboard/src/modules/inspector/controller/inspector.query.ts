import { cache } from "react";

import { getCurrentSession } from "@/modules/auth/controller/auth.query";
import type { OperatorSession } from "@/modules/auth/model/session.model";

/**
 * The signed-in Public Health Inspector, or null for anyone else. Checked by
 * the inspector layout and every inspector action; the database checks the
 * role and the kitchen assignment again inside each function.
 */
export const getInspectorSession = cache(async (): Promise<OperatorSession | null> => {
  const session = await getCurrentSession();
  if (!session || session.disabled || session.role !== "phi") return null;
  return session;
});
