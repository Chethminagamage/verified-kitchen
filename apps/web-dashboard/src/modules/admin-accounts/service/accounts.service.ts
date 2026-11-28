import { AdminConfigError, siteUrl } from "@/config/server-env";

import type { ActionState } from "@/modules/admin/model/admin.model";

import {
  displayName,
  isStaffRoleValue,
  setupLinkUrl,
  setupPageUrl,
  INVITE_LINK_LIFETIME,
  toStaffAccount,
  type InviteInput,
  type StaffAccount,
} from "../model/accounts.model";
import { AccountsRepository } from "../repository/accounts.repository";

/** Runs a step that needs the server's admin configuration; reports a missing setting clearly. */
async function withAdminConfig(run: () => Promise<ActionState>): Promise<ActionState> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AdminConfigError) return { ok: false, message: error.message };
    throw error;
  }
}

export class AccountsService {
  constructor(
    private readonly repository = new AccountsRepository(),
    private readonly origin: () => string = siteUrl
  ) {}

  async list(): Promise<StaffAccount[]> {
    return (await this.repository.list()).flatMap((row) => toStaffAccount(row) ?? []);
  }

  async get(userId: string): Promise<StaffAccount | null> {
    const [row] = await this.repository.list(userId);
    return row ? toStaffAccount(row) : null;
  }

  /**
   * Invites a new staff member: creates their login with its role and kitchen,
   * and emails them the invitation. If the email cannot be sent, the
   * invitation still works: the admin gets a one-time link to send instead.
   */
  async invite(input: InviteInput): Promise<ActionState> {
    return withAdminConfig(async () => {
      const origin = this.origin(); // fail before creating anything if the site URL is missing
      const exists = (message: string): ActionState => ({
        ok: false,
        message: `${message} Staff need their own account: a customer's app account cannot be used.`,
        fieldErrors: { email: "Already registered." },
      });

      const emailed = await this.repository.inviteByEmail(input.email, input.fullName, setupPageUrl(origin));
      if (!emailed.ok && emailed.reason === "exists") return exists(emailed.message);

      let userId: string;
      let fallbackLink: string | null = null;
      if (emailed.ok) {
        userId = emailed.userId;
      } else {
        const created = await this.repository.createInvitation(input.email, input.fullName);
        if (!created.ok) return created.reason === "exists" ? exists(created.message) : { ok: false, message: created.message };
        userId = created.userId;
        fallbackLink = setupLinkUrl(origin, created.tokenHash, "invite");
      }

      const onboarded = await this.repository.onboard(userId, input.role, input.kitchenId);
      if (!onboarded.ok) {
        await this.repository.deleteLogin(userId); // leave no half-made account behind
        return { ok: false, message: onboarded.message };
      }

      if (!fallbackLink) {
        await this.repository.noteEvent(userId, "account.invitation_emailed");
        return {
          ok: true,
          message: `Invitation emailed to ${input.email}. The link in it works once, for ${INVITE_LINK_LIFETIME}.`,
        };
      }
      return {
        ok: true,
        message: `${input.fullName} has been invited, but the email could not be sent. Send them this link yourself.`,
        link: { url: fallbackLink, recipient: input.fullName, purpose: "setup" },
      };
    });
  }

  /** Emails the invitation again to someone who has not accepted it yet. */
  async resendInvitation(userId: string): Promise<ActionState> {
    return withAdminConfig(async () => {
      const account = await this.get(userId);
      if (!account || account.status !== "invited") return { ok: false, message: "Only a pending invitation can be resent." };
      const sent = await this.repository.inviteByEmail(account.email, null, setupPageUrl(this.origin()));
      if (!sent.ok) {
        return { ok: false, message: "The email could not be sent. Use “New set-up link” to send them a link yourself." };
      }
      await this.repository.noteEvent(userId, "account.invitation_emailed");
      return { ok: true, message: `Invitation emailed again to ${account.email}.` };
    });
  }

  /** Withdraws an invitation that was never accepted: the unused login is removed. */
  async cancelInvitation(userId: string): Promise<ActionState> {
    return withAdminConfig(async () => {
      const account = await this.get(userId);
      if (!account || account.status !== "invited") {
        return { ok: false, message: "Only an invitation that was never accepted can be cancelled." };
      }
      const result = await this.repository.cancelInvitation(userId);
      return result.ok
        ? { ok: true, message: `The invitation for ${account.email} was cancelled.` }
        : { ok: false, message: result.message };
    });
  }

  /** A fresh one-time link: to finish set-up (never signed in) or to reset a forgotten password. */
  async issueLink(userId: string): Promise<ActionState> {
    return withAdminConfig(async () => {
      const account = await this.get(userId);
      if (!account) return { ok: false, message: "Staff account not found." };
      if (account.status === "disabled") return { ok: false, message: "Enable the account before sending it a link." };

      const origin = this.origin();
      const link = await this.repository.createPasswordLink(account.email);
      if (!link.ok) return { ok: false, message: link.message };

      const purpose = account.status === "invited" ? "setup" : "reset";
      await this.repository.noteEvent(userId, purpose === "setup" ? "account.setup_link_issued" : "account.reset_link_issued");
      return {
        ok: true,
        message: purpose === "setup" ? "New set-up link created." : "Password reset link created.",
        link: { url: setupLinkUrl(origin, link.tokenHash, "recovery"), recipient: displayName(account), purpose },
      };
    });
  }

  async changeRole(userId: string, role: unknown): Promise<ActionState> {
    if (!isStaffRoleValue(role)) return { ok: false, message: "Choose a role." };
    const result = await this.repository.setRole(userId, role);
    return result.ok ? { ok: true, message: "Role updated." } : { ok: false, message: result.message };
  }

  /**
   * Disabling is immediate in the database (all data access stops), then the
   * login is banned in Supabase Auth so the person cannot sign in again.
   */
  async setDisabled(userId: string, disabled: boolean): Promise<ActionState> {
    const result = await this.repository.setDisabled(userId, disabled);
    if (!result.ok) return { ok: false, message: result.message };

    let banned = false;
    try {
      banned = await this.repository.setLoginBanned(userId, disabled);
    } catch (error) {
      if (!(error instanceof AdminConfigError)) throw error;
    }
    if (!banned) {
      await this.repository.noteEvent(userId, "account.login_ban_failed");
      return {
        ok: true,
        message: disabled
          ? "Account disabled: it can no longer see any data. Its login could not be blocked in Supabase Auth; check SUPABASE_SECRET_KEY."
          : "Account enabled, but its login could not be unblocked in Supabase Auth; check SUPABASE_SECRET_KEY.",
      };
    }
    return { ok: true, message: disabled ? "Account disabled." : "Account enabled." };
  }
}
