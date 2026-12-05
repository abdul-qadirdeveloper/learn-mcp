import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../../src/db/client";
import { tenantKey } from "../../src/tenant";
import { callConfirmed, callTool, postMcp, readBody } from "../helpers/mcp";
import { signIn, type SignedIn } from "../helpers/sign-in";

/**
 * Prompt 5: company tools. Settings (Neon + KV cache), my companies, and the
 * admin-only member tools, each tried as an admin and as a plain member.
 */
const ownerUrl = env.TEST_OWNER_DATABASE_URL;
const text = (r: Awaited<ReturnType<typeof callTool>>) => r.result?.content?.[0]?.text ?? "";

describe("list_my_companies", () => {
  it("lists every company the user is in, marks this connection's one, and shows no ids", async () => {
    const owner = await signIn("Companies Owner");
    const user = await signIn("Companies Two-Hats", { joinOrgId: owner.orgId });
    const res = await callTool(user.token, "list_my_companies");
    const companies = res.result?.structuredContent?.companies as { name: string; role: string; current: boolean }[];
    expect(companies).toHaveLength(2); // their personal company and the one they joined
    expect(companies.filter((c) => c.current)).toEqual([{ name: "Companies Owner's company", role: "staff", current: true }]);
    expect(companies.find((c) => !c.current)?.role).toBe("manager");
    expect(JSON.stringify(res.result)).not.toContain(owner.orgId);
    expect(text(res)).toMatch(/reconnect/);
  });
});

describe("invite_member and remove_member", () => {
  let admin: SignedIn;
  let member: SignedIn;
  let newcomer: SignedIn;

  beforeAll(async () => {
    admin = await signIn("Members Admin");
    member = await signIn("Members Plain", { joinOrgId: admin.orgId });
    newcomer = await signIn("Members Newcomer"); // has an account, not yet in admin's company
  }, 60_000);

  const roleOf = async (user: SignedIn, orgId: string) =>
    (await env.DB.prepare(`select "role" as role from "member" where "organizationId" = ? and "userId" = ?`).bind(orgId, user.userId).first<{ role: string }>())?.role ?? null;

  it("members can't add or remove anyone", async () => {
    for (const [tool, args] of [["invite_member", { email: newcomer.email }], ["remove_member", { email: admin.email }]] as const) {
      const res = await callTool(member.token, tool, args);
      expect(res.result?.isError, tool).toBe(true);
      expect(text(res), tool).toContain("Forbidden (403)");
    }
    expect(await roleOf(newcomer, admin.orgId)).toBeNull();
  });

  it("an admin adds an existing account by email, to their own company only", async () => {
    const res = await callTool(admin.token, "invite_member", { email: newcomer.email.toUpperCase() });
    expect(res.result?.isError).toBeFalsy();
    expect(res.result?.structuredContent).toMatchObject({ email: newcomer.email, role: "staff" });
    expect(await roleOf(newcomer, admin.orgId)).toBe("member");
    // Adding them again changes nothing, and never demotes an admin.
    await callTool(admin.token, "invite_member", { email: admin.email, role: "staff" });
    expect(await roleOf(admin, admin.orgId)).toBe("admin");
  });

  // Step 16 (SECURITY.md R4): the answer can't tell anyone who has an account.
  it("answers the same way for an unknown email, a new member and an existing member", async () => {
    const someone = await signIn("Members Someone");
    const answer = async (email: string) => {
      const res = await callTool(admin.token, "invite_member", { email });
      const sc = res.result?.structuredContent as Record<string, unknown>;
      // Mask the email itself (the caller typed it), then compare everything else.
      return { isError: res.result?.isError ?? false, text: text(res).replaceAll(email, "<email>"), structured: { ...sc, email: "<email>" } };
    };
    const unknown = await answer("nobody-here@example.com");
    const added = await answer(someone.email);
    const again = await answer(someone.email);
    expect(unknown.isError).toBe(false);
    expect(added).toEqual(unknown);
    expect(again).toEqual(unknown);
    expect(unknown.text).toMatch(/sign up/);
    expect(await roleOf(someone, admin.orgId)).toBe("member");
  });

  it("a removed member loses access on their very next call", async () => {
    expect((await callTool(member.token, "get_current_user")).result?.isError).toBeFalsy();
    const res = await callConfirmed(admin.token, "remove_member", { email: member.email });
    expect(res.result?.isError).toBeFalsy();
    expect(await roleOf(member, admin.orgId)).toBeNull();
    const next = await postMcp(member.token, "tools/call", { name: "get_current_user", arguments: {} }, "get_current_user");
    expect(next.status).toBe(403);
  });

  it("can't remove the company's last manager, or someone from another company", async () => {
    const last = await callTool(admin.token, "remove_member", { email: admin.email });
    expect(last.result?.isError).toBe(true);
    expect(text(last)).toContain("only manager");

    const outsider = await signIn("Members Outsider");
    const res = await callTool(admin.token, "remove_member", { email: outsider.email });
    expect(res.result?.isError).toBe(true);
    expect(text(res)).toContain("not a member");
    expect(await roleOf(outsider, outsider.orgId)).toBe("admin"); // their own company is untouched
  });
});
