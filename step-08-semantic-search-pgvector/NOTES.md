Live MCP server: (added after the deploy in prompt 8)

# Step 08 notes: search by meaning with pgvector

- Neon: branches `step-08` (production) and `step-08-dev` in `learn-mcp` and in `learn-mcp-enterprise`; Hyperdrive `learn-mcp-step-08` and `learn-mcp-step-08-enterprise` (caching off). pgvector 0.8.7.
- Auth: D1 `learn-mcp-auth-step-08`. Settings cache: KV `learn-mcp-step-08-config`.
- Embeddings: `@cf/baai/bge-m3` on Workers AI (1,024 numbers), through the `AI` binding. Tests and CI use the test embedder `test-lexicon-v1` (`EMBEDDINGS=test`).

## Retrieval results (`npm run eval:retrieval`, 2026-12-01)

Twelve questions in `evals/retrieval.json`: six per company, five the policies answer and one off-topic.

| Embedder | Found in the top three | Abstained correctly | Threshold |
| --- | --- | --- | --- |
| bge-m3 (measured run) | 9 of 10 | 2 of 2 | 0.5 |
| test-lexicon-v1 (CI) | 10 of 10 | 2 of 2 | 0.2 |

**How the bge-m3 threshold was chosen.** With `--report`, the lowest score of an expected rule was 0.565 and the highest best score of an off-topic question was 0.357. Any threshold between them answers every answerable question and abstains on both off-topic ones. 0.5 sits nearer the answers on purpose: a question that is on topic but not covered (say, free shipping) should abstain rather than get the nearest rule. The test embedder has its own scale (0.236 lowest expected, 0.149 highest off-topic), so its threshold is 0.2.

**The miss.** "A customer opened the box and now wants their money back" ranks returns line 4 (unopened items, full refund) first and the right rule, line 5 (opened items, store credit only), fourth. The two rules differ by one word, which is exactly where embeddings are weakest (book lesson 19.14). The bge-m3 baseline is therefore 9, and the miss is recorded here rather than hidden by rewording the question.

**One question accepts two rules.** "Can I knock some money off a big order myself, or does someone have to sign off?" is fully answered by discounts line 4 (the limit without approval) or line 5 (approval above it), so it expects either.

## Search by words beside search by meaning (products)

`evals/products.json`, first result right, with bge-m3:

| Questions | Meaning | Words | Hybrid (RRF) |
| --- | --- | --- | --- |
| By code or spec ("10000mAh", "128GB microSD", "20W charger") | 2 of 3 | 3 of 3 | 3 of 3 |
| By need ("music without wires", "back up photos", "charged on a road trip") | 3 of 3 | 2 of 3 | 2 of 3 |

Hybrid fixed the code question ("10000mAh") but broke a need question ("keep my phone charged on a long road trip" went to the Bluetooth Speaker, because its description mentions a phone). Five of six either way, so hybrid search was **not added**. Exact names and codes are already served by search by words elsewhere, such as the product-name filter of `list_orders`.

## CI

`.github/workflows/step-08-retrieval.yml` (at the repo root) runs `npm run eval:retrieval:ci` and the embedding unit tests on every push that touches step 8. It fails when either number drops below `evals/baseline.json`.
