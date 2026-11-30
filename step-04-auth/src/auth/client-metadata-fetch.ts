import type { ClientMetadataResourceFetch } from "@better-auth/oauth-provider";

/**
 * How Better Auth downloads a Client ID Metadata Document (CIMD).
 *
 * With CIMD, an app such as Claude says "my client_id is
 * https://claude.ai/.../client.json", and our server fetches that URL to learn
 * the app's name and redirect URIs. Fetching a URL that a stranger chose is a
 * classic server-side request forgery (SSRF) risk, so Better Auth makes us
 * supply the fetch ourselves and asks it to:
 *   1. refuse special-use addresses (localhost, private ranges, cloud metadata),
 *   2. resolve the hostname once and pin that address, and
 *   3. refuse redirects.
 *
 * On Cloudflare Workers we can't do (2) ourselves: a Worker has no DNS API or
 * raw sockets for HTTPS, and `fetch` resolves names inside Cloudflare's network.
 * What makes this acceptable here: a Worker's `fetch` goes out to the public
 * Internet from Cloudflare's edge, so there is no private network of ours
 * behind it to reach. We still do every check we can, below.
 */
const MAX_BYTES = 64 * 1024; // metadata documents are small JSON files
const TIMEOUT_MS = 5_000;

// Hostnames that are never a public client's metadata host.
const BLOCKED_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.arpa)$/i;
// A literal IPv4 address, or any IPv6 address (always written in brackets in a URL).
const IP_LITERAL = /^(\d{1,3}(\.\d{1,3}){3}|\[.*\])$/;

export const fetchClientMetadataResource: ClientMetadataResourceFetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));

  if (url.protocol !== "https:") throw new Error("Client metadata must be fetched over HTTPS.");
  if (url.username || url.password) throw new Error("Client metadata URLs must not contain credentials.");
  if (url.port && url.port !== "443") throw new Error("Client metadata must be served on the standard HTTPS port.");
  if (BLOCKED_HOST.test(url.hostname) || IP_LITERAL.test(url.hostname)) {
    throw new Error("Client metadata must be served from a public hostname, not an IP address or local name.");
  }

  const response = await fetch(url, {
    ...init,
    method: "GET",
    redirect: "manual", // (3) never follow a redirect to somewhere else
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error("Client metadata URLs must not redirect.");
  }

  const body = await readAtMost(response, MAX_BYTES);
  return new Response(body, { status: response.status, headers: response.headers });
};

/** Reads the body in chunks and stops past `limit`, so a huge response can't exhaust the Worker's memory. */
async function readAtMost(response: Response, limit: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new Error("Client metadata document is too large.");
      }
      chunks.push(value);
    }
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
