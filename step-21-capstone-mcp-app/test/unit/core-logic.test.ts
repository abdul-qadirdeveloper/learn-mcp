import { describe, expect, it } from "vitest";
import { errorCode } from "../../src/security/redact";

// Step 17: unit tests for small pieces of core logic that had no test of their
// own. No database, no token, no network: each runs in milliseconds, so a
// broken helper is caught before any slower integration test runs.

describe("errorCode (what of an error may be logged)", () => {
  it("keeps a Postgres SQLSTATE and nothing else", () => {
    const pgError = Object.assign(new Error('Key (org_id, email)=(org1, ana@example.com) already exists'), { code: "23505" });
    expect(errorCode(pgError)).toBe("23505");
  });

  it("falls back to the class name, never the message", () => {
    expect(errorCode(new TypeError("postgres://owner:secret@host/db"))).toBe("TypeError");
    expect(errorCode({ code: "not-a-sqlstate" })).toBe("unknown");
    expect(errorCode(null)).toBe("unknown");
    expect(errorCode("a string")).toBe("unknown");
  });
});
