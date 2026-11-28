"use server";

import { redirect } from "next/navigation";

import { localDate, parseInspectionForm, type Verification } from "../model/inspector.model";
import { InspectorAccessError } from "../repository/inspector.repository";
import { InspectorService } from "../service/inspector.service";

import { getInspectorSession } from "./inspector.query";

const service = new InspectorService();

export type VerifyState = { ok: true; verification: Verification; checkedAt: string } | { ok: false; message: string } | null;

/** "Verify on the blockchain": database chain check + Health Authority ledger comparison. */
export async function verifyChainAction(kitchenId: string): Promise<VerifyState> {
  if (!(await getInspectorSession())) return { ok: false, message: "Your session has ended. Sign in again." };
  try {
    return { ok: true, verification: await service.verify(kitchenId), checkedAt: new Date().toISOString() };
  } catch (error) {
    if (error instanceof InspectorAccessError) return { ok: false, message: "This kitchen is not assigned to you." };
    console.error("[inspector] verification failed:", error);
    return { ok: false, message: "Verification is unavailable right now. Please try again." };
  }
}

export type InspectionFormState = { message: string; fieldErrors?: Record<string, string> } | null;

/** Records an inspection (immutable; written into the kitchen's audit chain). */
export async function recordInspectionAction(
  kitchenId: string,
  timeZone: string,
  _prev: InspectionFormState,
  formData: FormData,
): Promise<InspectionFormState> {
  if (!(await getInspectorSession())) return { message: "Your session has ended. Sign in again to record the inspection." };
  const parsed = parseInspectionForm(formData, localDate(new Date(), timeZone));
  if (!parsed.ok) return { message: "Check the highlighted fields.", fieldErrors: parsed.fieldErrors };
  try {
    await service.recordInspection(kitchenId, parsed.value);
  } catch (error) {
    if (error instanceof InspectorAccessError) return { message: "This kitchen is not assigned to you." };
    console.error("[inspector] recording an inspection failed:", error);
    return { message: "The inspection could not be saved. Please try again." };
  }
  redirect(`/inspector/kitchens/${kitchenId}?recorded=1`);
}
