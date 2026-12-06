import { env } from "cloudflare:workers";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withDb } from "../../src/db/client";
import { CATALOG_URI, supplierTermsUri } from "../../src/tools/inventory-resources";
import { weeklyStockCheckText } from "../../src/tools/weekly-stock-check";
import { removeCompanyInventory, seedCompanyInventory } from "../helpers/inventory";
import { postMcp, readBody } from "../helpers/mcp";
import { signIn, type SignedIn } from "../helpers/sign-in";

/** NOTES.md extra 3: the catalog and supplier terms as resources, and the weekly stock check prompt. */
const ownerUrl = env.TEST_OWNER_DATABASE_URL;
type Read = { result?: { contents: { uri: string; text: string }[]; _meta?: unknown }; error?: { code: number } };
type List = { result: { resources: { uri: string; name: string }[] } };

const read = async (token: string, uri: string) => (await readBody(await postMcp(token, "resources/read", { uri }, uri))) as unknown as Read;

describe("weekly_stock_check prompt", () => {
  it("is listed and walks through the checks without acting", async () => {
    const { token } = await signIn("Prompt Reader");
    const listed = (await readBody(await postMcp(token, "prompts/list"))).result as unknown as { prompts: { name: string }[] };
    expect(listed.prompts.map((p) => p.name)).toContain("weekly_stock_check");
    const got = (await readBody(await postMcp(token, "prompts/get", { name: "weekly_stock_check", arguments: { focus: "deliveries" } }, "weekly_stock_check"))).result as unknown as {
      messages: { content: { text: string } }[];
    };
    const text = got.messages[0]!.content.text;
    expect(text).toBe(weeklyStockCheckText("deliveries"));
    expect(text).toMatch(/overdue_only/);
    expect(text).not.toMatch(/low_only/);
    expect(text).toMatch(/Don't approve, send, receive, cancel or submit anything/);
  });
});

describe.skipIf(!ownerUrl)("inventory resources", () => {
  let a: SignedIn;
  let b: SignedIn;
  let aSupplier = 0;

  beforeAll(async () => {
    [a, b] = await Promise.all([signIn("Resources A"), signIn("Resources B")]);
    await seedCompanyInventory(ownerUrl, a.orgId, "a", a.userId);
    await seedCompanyInventory(ownerUrl, b.orgId, "b", b.userId);
    aSupplier = await withDb(ownerUrl, async (db) =>
      (await db.query<{ supplier_id: number }>("select supplier_id from inv_suppliers where org_id = $1 and name = 'Oakfield Dairy'", [a.orgId])).rows[0]!.supplier_id,
    );
  }, 90_000);

  afterAll(async () => {
    if (a) await removeCompanyInventory(ownerUrl, a.orgId);
    if (b) await removeCompanyInventory(ownerUrl, b.orgId);
  });

  it("serves each company its own catalog", async () => {
    const mine = (await read(a.token, CATALOG_URI)).result!.contents[0]!.text;
    const theirs = (await read(b.token, CATALOG_URI)).result!.contents[0]!.text;
    expect(mine).toContain("OAT-MILK-1L");
    expect(mine).not.toContain("RICE-5KG");
    expect(theirs).toContain("RICE-5KG");
    expect(theirs).not.toContain("OAT-MILK-1L");
  });

  it("lists and serves only the caller's own supplier terms; another company's id looks missing", async () => {
    const listA = ((await readBody(await postMcp(a.token, "resources/list"))) as unknown as List).result.resources;
    expect(listA.map((r) => r.uri)).toContain(supplierTermsUri(aSupplier));
    const listB = ((await readBody(await postMcp(b.token, "resources/list"))) as unknown as List).result.resources;
    expect(listB.map((r) => r.uri)).not.toContain(supplierTermsUri(aSupplier));

    const terms = (await read(a.token, supplierTermsUri(aSupplier))).result!.contents[0]!.text;
    expect(terms).toMatch(/Oakfield Dairy[\s\S]*Lead time: 2 days[\s\S]*Net 7[\s\S]*Chilled delivery only/);
    expect(terms).toMatch(/Data notice/);
    const foreign = await read(b.token, supplierTermsUri(aSupplier));
    const missing = await read(b.token, supplierTermsUri(999_999_999));
    expect(foreign.error?.code).toBe(-32602);
    expect(missing.error?.code).toBe(-32602);
  });

  it("marks every read private and uncached, so no shared cache serves it to another company", async () => {
    for (const uri of [CATALOG_URI, supplierTermsUri(aSupplier)]) {
      const body = JSON.stringify((await readBody(await postMcp(a.token, "resources/read", { uri }, uri))).result);
      expect(body, uri).toMatch(/"cacheScope":"private"/);
      expect(body, uri).toMatch(/"ttlMs":0/);
    }
  });
});
