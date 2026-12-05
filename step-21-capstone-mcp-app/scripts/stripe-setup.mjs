// Step 20: sets up Stripe (TEST MODE ONLY) for this server. Safe to run again.
//
//   npm run stripe:setup                    products and prices only (reads .dev.vars)
//   npm run stripe:setup -- --production    ...and the production Worker's webhook endpoint (.dev.vars.production)
//   npm run stripe:setup -- --staging       ...and the staging Worker's webhook endpoint (.dev.vars.staging)
//
// It creates, if they are missing:
//   * the products "Stockroom Pro" and "Stockroom Team", each with a monthly
//     US dollar price whose lookup key (stockroom_pro_monthly,
//     stockroom_team_monthly) is how the Worker finds it (src/billing/plans.ts),
//     so no price id is ever copied into the code;
//   * with --production or --staging, a webhook endpoint at
//     <BETTER_AUTH_URL>/stripe/webhook for the four events the Worker handles.
//     Stripe shows an endpoint's signing secret only when it is created, so the
//     script writes it straight into that vars file as STRIPE_WEBHOOK_SECRET
//     (never printing it); deploy with --secrets-file to send it to the Worker.
//
// The Stripe key comes from STRIPE_SECRET_KEY in the same vars file. A live
// key is refused: this bootcamp uses Stripe in test mode only.
import { readFileSync, writeFileSync } from "node:fs";
import Stripe from "stripe";

const target = process.argv.includes("--production") ? "production" : process.argv.includes("--staging") ? "staging" : "dev";
const varsFile = { dev: ".dev.vars", production: ".dev.vars.production", staging: ".dev.vars.staging" }[target];
process.loadEnvFile(varsFile);

const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!/^(sk|rk)_test_/.test(key)) {
  console.error(`STRIPE_SECRET_KEY in ${varsFile} must be a Stripe TEST-mode secret key (sk_test_...). Stripe dashboard: Test mode, Developers, API keys.`);
  process.exit(1);
}
const stripe = new Stripe(key);

// Must match src/billing/plans.ts.
const PLANS = [
  { lookupKey: "stockroom_pro_monthly", product: "Stockroom Pro", cents: 2900, description: "10,000 tool calls, 40 report units and 10,000 imported rows a month, per company." },
  { lookupKey: "stockroom_team_monthly", product: "Stockroom Team", cents: 9900, description: "50,000 tool calls, 200 report units and 100,000 imported rows a month, per company." },
];
const EVENTS = ["checkout.session.completed", "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted"];

for (const plan of PLANS) {
  const existing = (await stripe.prices.list({ lookup_keys: [plan.lookupKey], active: true, limit: 1 })).data[0];
  if (existing) {
    console.log(`price ${plan.lookupKey}: already there (${existing.id}, ${existing.unit_amount / 100} ${existing.currency.toUpperCase()} a ${existing.recurring?.interval})`);
    continue;
  }
  const product = await stripe.products.create({ name: plan.product, description: plan.description });
  const price = await stripe.prices.create({
    product: product.id,
    currency: "usd",
    unit_amount: plan.cents,
    recurring: { interval: "month" },
    lookup_key: plan.lookupKey,
  });
  console.log(`price ${plan.lookupKey}: created ${price.id} on product ${product.id}`);
}

if (target === "dev") {
  console.log("\nNo webhook endpoint for dev: Stripe can't reach localhost. To try webhooks locally, run `stripe listen --forward-to localhost:8787/stripe/webhook` and put the whsec_ it prints in .dev.vars.");
  process.exit(0);
}

// The Worker's public URL, from wrangler.jsonc (top level for production, env.staging for staging).
const config = readFileSync("wrangler.jsonc", "utf8");
const urls = [...config.matchAll(/"BETTER_AUTH_URL":\s*"(https:\/\/[^"]+)"/g)].map((m) => m[1]);
const origin = target === "staging" ? urls.find((u) => u.includes("-staging.")) : urls.find((u) => !u.includes("-staging."));
if (!origin) {
  console.error("Couldn't find BETTER_AUTH_URL in wrangler.jsonc.");
  process.exit(1);
}
const url = `${origin}/stripe/webhook`;

const endpoints = await stripe.webhookEndpoints.list({ limit: 100 });
const found = endpoints.data.find((e) => e.url === url);
if (found) {
  const missing = EVENTS.filter((e) => !found.enabled_events.includes(e));
  if (missing.length > 0) await stripe.webhookEndpoints.update(found.id, { enabled_events: EVENTS });
  console.log(`webhook ${url}: already there (${found.id})${missing.length ? ", events updated" : ""}.`);
  if (!/^STRIPE_WEBHOOK_SECRET=whsec_/m.test(readFileSync(varsFile, "utf8"))) {
    console.log(`  Its signing secret isn't in ${varsFile}. Stripe dashboard: Developers, Webhooks, this endpoint, "Reveal" the signing secret, and paste it as STRIPE_WEBHOOK_SECRET.`);
  }
  process.exit(0);
}

const endpoint = await stripe.webhookEndpoints.create({
  url,
  enabled_events: EVENTS,
  description: `learn-mcp-step-21 ${target}: plan changes`,
});
const vars = readFileSync(varsFile, "utf8");
const line = `STRIPE_WEBHOOK_SECRET=${endpoint.secret}`;
writeFileSync(varsFile, /^STRIPE_WEBHOOK_SECRET=.*$/m.test(vars) ? vars.replace(/^STRIPE_WEBHOOK_SECRET=.*$/m, line) : `${vars.trimEnd()}\n${line}\n`);
console.log(`webhook ${url}: created ${endpoint.id}; its signing secret is now in ${varsFile} (not shown).`);
