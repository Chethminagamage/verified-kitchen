import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = {
  resetPasswordForEmail: vi.fn(),
  getUser: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
};
vi.mock("@/infrastructure/supabase/server", () => ({ createClient: vi.fn(async () => ({ auth })) }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
}));

import { requestPasswordResetAction, setNewPasswordAction } from "@/modules/auth/controller/password-reset.actions";
import { isSignInPage } from "@/modules/auth/model/auth.model";
import {
  forgotPathFor,
  loginPathFor,
  parseResetEmail,
  parseResetOrigin,
  resetCallbackUrl,
  RESET_MESSAGES,
  signInNotice,
} from "@/modules/auth/model/password-reset.model";

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

beforeEach(() => vi.clearAllMocks());

describe("password reset rules", () => {
  it("returns people to the sign-in page they came from", () => {
    expect(parseResetOrigin("admin")).toBe("admin");
    expect(parseResetOrigin("anything-else")).toBe("staff");
    expect(loginPathFor("admin")).toBe("/admin/login");
    expect(forgotPathFor("staff")).toBe("/account/forgot");
    expect(parseResetOrigin("inspector")).toBe("inspector");
    expect(loginPathFor("inspector")).toBe("/inspector/login");
    expect(forgotPathFor("inspector")).toBe("/account/forgot?from=inspector");
    expect(resetCallbackUrl("http://localhost:3000/", "admin")).toBe(
      "http://localhost:3000/account/reset/callback?from=admin",
    );
  });

  it("tidies the email and refuses non-addresses", () => {
    expect(parseResetEmail("  Admin@Example.COM ")).toBe("admin@example.com");
    expect(parseResetEmail("not-an-email")).toBeNull();
    expect(parseResetEmail(null)).toBeNull();
  });

  it("the forgot and reset pages work without a session", () => {
    for (const path of ["/account/forgot", "/account/reset", "/account/reset/callback"]) expect(isSignInPage(path)).toBe(true);
    expect(isSignInPage("/dashboard")).toBe(false);
  });

  it("only a known notice code shows a message", () => {
    expect(signInNotice("password_changed")).toMatch(/password was changed/);
    expect(signInNotice("<script>")).toBeUndefined();
  });
});

describe("asking for a reset link", () => {
  it("sends the link to the callback for the right site", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: null });
    const result = await requestPasswordResetAction(null, form({ email: "Admin@Example.com", from: "admin" }));
    expect(result).toEqual({ sent: true, email: "admin@example.com" });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("admin@example.com", {
      redirectTo: "http://localhost:3000/account/reset/callback?from=admin",
    });
  });

  it("answers the same for an unknown address (never reveals who has an account)", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: { code: "user_not_found", status: 400 } });
    expect(await requestPasswordResetAction(null, form({ email: "nobody@example.com" }))).toEqual({
      sent: true,
      email: "nobody@example.com",
    });
  });

  it("explains rate limits and refuses a malformed email without calling Supabase", async () => {
    auth.resetPasswordForEmail.mockResolvedValue({ error: { code: "over_email_send_rate_limit", status: 429 } });
    expect(await requestPasswordResetAction(null, form({ email: "a@b.co" }))).toEqual({ sent: false, message: RESET_MESSAGES.tooMany });
    vi.clearAllMocks();
    expect(await requestPasswordResetAction(null, form({ email: "nope" }))).toEqual({
      sent: false,
      message: RESET_MESSAGES.invalidEmail,
    });
    expect(auth.resetPasswordForEmail).not.toHaveBeenCalled();
  });
});

describe("choosing the new password", () => {
  it("checks the password rules before saving", async () => {
    expect(await setNewPasswordAction(null, form({ password: "short", confirm: "short" }))).toEqual({
      message: "Use at least 10 characters.",
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("an expired link cannot change anything", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null } });
    expect(await setNewPasswordAction(null, form({ password: "a long new password", confirm: "a long new password" }))).toEqual({
      message: RESET_MESSAGES.expired,
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("saves it, signs out, and sends the admin back to the admin sign-in", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "u1", email: "admin@example.com" } } });
    auth.updateUser.mockResolvedValue({ error: null });
    auth.signOut.mockResolvedValue({ error: null });
    await expect(
      setNewPasswordAction(null, form({ password: "a long new password", confirm: "a long new password", from: "admin" })),
    ).rejects.toThrow("REDIRECT /admin/login?notice=password_changed");
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "a long new password" });
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
});
