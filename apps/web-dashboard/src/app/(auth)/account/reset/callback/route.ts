import { NextResponse, type NextRequest } from "next/server";

import { createClient } from "@/infrastructure/supabase/server";
import { startSessionClock } from "@/modules/auth/repository/auth.repository";
import { forgotPathFor, parseResetOrigin } from "@/modules/auth/model/password-reset.model";

/**
 * Where the emailed reset link lands. Exchanges the one-time code for a
 * session (same browser that asked for the link), then shows the
 * "choose a new password" page. An expired or reused link goes back to the
 * forgot-password page with an explanation.
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const origin = parseResetOrigin(searchParams.get("from"));
  const code = searchParams.get("code");

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // The site ends sessions without this clock, so start it for the reset step.
      await startSessionClock();
      return NextResponse.redirect(new URL(`/account/reset?from=${origin}`, request.url));
    }
  }
  const forgot = new URL(forgotPathFor(origin), request.url);
  forgot.searchParams.set("error", "expired");
  return NextResponse.redirect(forgot);
}
