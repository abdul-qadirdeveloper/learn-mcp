import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openCheckoutLink } from "../../src/billing/stripe";
import { companyUsageFor } from "../../src/billing/usage";
import { callConfirmed, callTool, confirmationTokenIn } from "../helpers/mcp";
import { removeCompany } from "../helpers/seed";
import { signIn, type SignedIn } from "../helpers/sign-in";

// Step 20, prompt 4: the plan, checked on every tool call. Each test company
// starts on Free. To reach a limit without hundreds of calls, a test fills the
// company's month directly in its CompanyUsage Durable Object, then makes the
// next call through /mcp exactly as a client would.
const ownerUrl = env.TEST_OWNER_DATABASE_URL;

const textOf = (res: Awaited<ReturnType<typeof callTool>>) => res.result?.content?.[0]?.text ?? "";
const linkIn = (text: string) => /(http\S+\/billing\/checkout\?t=[\w.-]+)/.exec(text)?.[1] ?? null;

/** Uses up `amount` of the company's month (after one call has loaded its plan). */
async function useUp(orgId: string, amount: { calls?: number; reportUnits?: number; importRows?: number }) {
  const result = await companyUsageFor({ orgId }).take(amount);
  expect(result.kind).toBe("ok");
}

describe.skipIf(!ownerUrl)("plan limits on Free", () => {
  let admin: SignedIn;
  let member: SignedIn;

  beforeAll(async () => {
    admin = await signIn("Plan Free Admin", { plan: "free" });
    member = await signIn("Plan Free Member", { joinOrgId: admin.orgId });
  });
  afterAll(async () => {
    if (admin) await removeCompany(ownerUrl, admin.orgId);
  });

  it("get_my_plan shows Free, its limits and an upgrade to Pro for an admin", async () => {
    const res = await callTool(admin.token, "get_my_plan");
    expect(res.result?.isError).toBeFalsy();
    const plan = res.result?.structuredContent as {
      plan: { id: string; price_usd: number };
      usage: { calls: { used: number; limit: number }; report_units: { limit: number }; import_rows: { limit: number } };
      upgrade: { plan: string; link: string | null } | null;
      is_admin: boolean;
    };
    expect(plan.plan).toMatchObject({ id: "free", price_usd: 0 });
    expect(plan.usage.calls.limit).toBe(300);
    expect(plan.usage.report_units.limit).toBe(4);
    expect(plan.usage.import_rows.limit).toBe(200);
    expect(plan.is_admin).toBe(true);
    expect(plan.upgrade).toMatchObject({ plan: "pro" });
    expect(plan.upgrade?.link).toContain("/billing/checkout?t=");
  });

  it("refuses the call after the month's limit, says why and when it resets, and offers an admin the upgrade", async () => {
    const before = (await callTool(admin.token, "get_my_plan")).result?.structuredContent as { usage: { calls: { used: number } } };
    await useUp(admin.orgId, { calls: 300 - before.usage.calls.used });

    const refused = await callTool(admin.token, "get_sales_summary", { group_by: "month" });
    expect(refused.result?.isError).toBe(true);
    const text = textOf(refused);
    expect(text).toMatch(/^Plan limit reached: .* Free plan, which includes 300 tool calls a month/);
    expect(text).toContain("nothing was changed");
    expect(text).toMatch(/resets on \d{4}-\d{2}-01/);
    expect(text).toContain('upgrade_plan with plan "pro"');
    // The link opens Stripe's checkout for THIS company and plan, outside the chat.
    const link = linkIn(text);
    expect(link).not.toBeNull();
    const sealed = await openCheckoutLink(new URL(link!).searchParams.get("t")!);
    expect(sealed).toMatchObject({ orgId: admin.orgId, userId: admin.userId, plan: "pro" });
  });

  it("tells a member to ask an admin, with no link", async () => {
    const refused = await callTool(member.token, "get_sales_summary", { group_by: "month" });
    const text = textOf(refused);
    expect(text).toMatch(/^Plan limit reached/);
    expect(text).toContain("Only an admin");
    expect(linkIn(text)).toBeNull();
  });

  it("still answers get_my_plan at the limit, so the user can see what happened", async () => {
    const res = await callTool(member.token, "get_my_plan");
    expect(res.result?.isError).toBeFalsy();
    const plan = res.result?.structuredContent as { usage: { calls: { used: number; limit: number } }; upgrade: { link: string | null } | null; is_admin: boolean };
    expect(plan.usage.calls).toEqual({ used: 300, limit: 300 });
    expect(plan.is_admin).toBe(false);
    expect(plan.upgrade?.link ?? null).toBeNull();
  });
});

describe.skipIf(!ownerUrl)("upgrade_plan", () => {
  let admin: SignedIn;

  beforeAll(async () => {
    admin = await signIn("Plan Upgrade Admin", { plan: "free" });
  });
  afterAll(async () => {
    if (admin) await removeCompany(ownerUrl, admin.orgId);
  });

  // These test requests declare no elicitation capability, like a client
  // without URL-mode elicitation. (URL mode needs Stripe's API, so it is
  // checked by hand in Claude in prompt 7.)
  it("gives a client that can't open pages a sealed link, and changes nothing", async () => {
    const res = await callTool(admin.token, "upgrade_plan", { plan: "team" });
    expect(res.result?.isError).toBeFalsy();
    const out = res.result?.structuredContent as { plan: string; status: string; link: string };
    expect(out).toMatchObject({ plan: "team", status: "link" });
    expect(await openCheckoutLink(new URL(out.link).searchParams.get("t")!)).toMatchObject({ orgId: admin.orgId, plan: "team" });
    expect(textOf(res)).toContain("never ask for card details");
    const plan = (await callTool(admin.token, "get_my_plan")).result?.structuredContent as { plan: { id: string } };
    expect(plan.plan.id).toBe("free");
  });

  it("doesn't count against the month's calls", async () => {
    const before = (await callTool(admin.token, "get_my_plan")).result?.structuredContent as { usage: { calls: { used: number } } };
    await callTool(admin.token, "upgrade_plan", { plan: "pro" });
    const after = (await callTool(admin.token, "get_my_plan")).result?.structuredContent as { usage: { calls: { used: number } } };
    expect(after.usage.calls.used).toBe(before.usage.calls.used);
  });
});

describe.skipIf(!ownerUrl)("the cost of a report", () => {
  let admin: SignedIn;

  beforeAll(async () => {
    admin = await signIn("Plan Report Admin", { plan: "free" });
  });
  afterAll(async () => {
    if (admin) await removeCompany(ownerUrl, admin.orgId);
  });

  it("asks before a year-long report uses all of Free's report units, then counts them", async () => {
    const first = await callTool(admin.token, "start_sales_report");
    expect(confirmationTokenIn(first)).not.toBeNull();
    expect(textOf(first)).toContain("uses 4 of");
    expect(textOf(first)).toContain("4 report units");

    const started = await callConfirmed(admin.token, "start_sales_report");
    expect(started.result?.isError).toBeFalsy();
    expect(started.result?.structuredContent).toMatchObject({ status: "running" });

    const plan = (await callTool(admin.token, "get_my_plan")).result?.structuredContent as { usage: { report_units: { used: number; limit: number } } };
    expect(plan.usage.report_units).toEqual({ used: 4, limit: 4 });
  });

  it("refuses the next report before asking anything, because it can't fit", async () => {
    const refused = await callTool(admin.token, "start_sales_report");
    expect(confirmationTokenIn(refused)).toBeNull();
    expect(textOf(refused)).toMatch(/^Plan limit reached: .* 4 report units a month/);
  });
});
