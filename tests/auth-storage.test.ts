import { describe, expect, it } from "vitest";
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError, AuthUnknownError } from "@supabase/supabase-js";

class MemStorage {
  m = new Map<string, string>();
  getItem(k: string) {
    return this.m.has(k) ? this.m.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.m.set(k, String(v));
  }
  removeItem(k: string) {
    this.m.delete(k);
  }
}
const g = globalThis as unknown as { localStorage: MemStorage };
g.localStorage = new MemStorage();

const { getSetting } = await import("../src/data/store");
const { authStorage, signInIsGone } = await import("../src/data/cloud");
const KEY = "planner-sync-auth";
const session = (rt: string) => JSON.stringify({ access_token: "a", refresh_token: rt, expires_at: 1, user: { id: "u1", email: "me@test.dev" } });

describe("sign-in storage", () => {
  it("moves a sign-in saved by an older version out of localStorage", async () => {
    g.localStorage.setItem(KEY, session("old"));
    expect(await authStorage.getItem(KEY)).toBe(session("old"));
    expect(g.localStorage.getItem(KEY)).toBeNull();
    expect(await getSetting(`auth:${KEY}`)).toBe(session("old"));
  });

  it("keeps a copy when supabase throws the sign-in away, and drops it on the next save", async () => {
    await authStorage.setItem(KEY, session("rt1"));
    await authStorage.removeItem(KEY);
    expect(await authStorage.getItem(KEY)).toBeNull();
    expect(JSON.parse((await getSetting("sync_auth_kept"))!).refresh_token).toBe("rt1");
    await authStorage.setItem(KEY, session("rt2"));
    expect(await getSetting("sync_auth_kept")).toBe("");
    expect(await authStorage.getItem(KEY)).toBe(session("rt2"));
  });
});

describe("which refresh failures end a sign-in", () => {
  it("ends it only when the server says the sign-in is no longer valid", () => {
    expect(signInIsGone(new AuthApiError("Invalid Refresh Token: Already Used", 400, "refresh_token_already_used"))).toBe(true);
    expect(signInIsGone(new AuthApiError("Invalid Refresh Token: Refresh Token Not Found", 400, "refresh_token_not_found"))).toBe(true);
    expect(signInIsGone(new AuthSessionMissingError())).toBe(true);
    // a captive portal or proxy page, no network, a server hiccup
    expect(signInIsGone(new AuthUnknownError("Unexpected token <", null))).toBe(false);
    expect(signInIsGone(new AuthRetryableFetchError("Failed to fetch", 0))).toBe(false);
    expect(signInIsGone(new AuthApiError("Too many requests", 429, "over_request_rate_limit"))).toBe(false);
    expect(signInIsGone(null)).toBe(false);
  });
});
