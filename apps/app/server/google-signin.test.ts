// Google sign-in end to end against the real Convex functions (convex-test):
// start → Google (faked token endpoint) → callback → session, account linking,
// the gate requirement for new accounts, and verified-email role grants.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { api } from "../convex/_generated/api";
import {
  handleAuthSigninRequest,
  handleAuthSignupRequest,
  handleGoogleAuthCallbackRequest,
  handleGoogleAuthStartRequest,
} from "./api/auth";
import { handleToolsRequest } from "./api/tools";
import { SECRET_BODY, SITE, cookieFor, createFixture, jsonRequest, type Fixture } from "./chat-security-fixture";
import { fakeIdToken } from "./google-oauth.fixture";
import { USER_SESSION_COOKIE, createPasswordSalt, hashPassword } from "./user-auth";

const CLIENT_ID = "client-123.apps.googleusercontent.com";
const ORIGIN = "http://127.0.0.1";
const realFetch = globalThis.fetch;
const ENV_KEYS = ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REDIRECT_URI", "WIKI_PASSWORD_AUTH"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));

beforeEach(() => {
  process.env.GOOGLE_OAUTH_CLIENT_ID = CLIENT_ID;
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "client-secret";
  delete process.env.GOOGLE_OAUTH_REDIRECT_URI;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

type GoogleAccount = { sub: string; email: string; name?: string; email_verified?: boolean; hd?: string };

/** Run the whole browser round trip and return the callback response. */
async function signInWithGoogle(fixture: Fixture, account: GoogleAccount, { redirect = "/wiki/page", cookie = "", link = false } = {}) {
  const start = await handleGoogleAuthStartRequest(
    new Request(`${ORIGIN}/api/auth/google?redirect=${encodeURIComponent(redirect)}${link ? "&link=1" : ""}`, { headers: cookie ? { cookie } : {} }),
    fixture.client,
    SITE,
  );
  expect(start.status).toBe(302);
  const authorize = new URL(start.headers.get("location")!);
  expect(authorize.hostname).toBe("accounts.google.com");
  const flowCookie = start.headers.get("set-cookie")!.split(";")[0]!;

  const exchanges: URLSearchParams[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    exchanges.push(new URLSearchParams(String(init?.body)));
    return Response.json({
      id_token: fakeIdToken({
        iss: "https://accounts.google.com",
        aud: CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) + 3600,
        nonce: authorize.searchParams.get("nonce"),
        email_verified: true,
        ...account,
      }),
    });
  }) as typeof fetch;

  const callback = await handleGoogleAuthCallbackRequest(
    new Request(
      `${ORIGIN}/api/auth/google/callback?code=auth-code&state=${authorize.searchParams.get("state")}`,
      { headers: { cookie: [flowCookie, cookie].filter(Boolean).join("; ") } },
    ),
    fixture.client,
    SITE,
  );
  return { callback, exchanges, authorize };
}

const sessionCookie = (response: Response) =>
  response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${USER_SESSION_COOKIE}=`))?.split(";")[0];

async function sessionUser(fixture: Fixture, cookie: string) {
  const { getSessionUser } = await import("./reader-access");
  return getSessionUser(new Request(`${ORIGIN}/`, { headers: { cookie } }), fixture.client, SITE);
}

test("a new Google account signs in, lands on its page and gets a session", async () => {
  const fixture = await createFixture({ passwordGate: false });
  const { callback, exchanges, authorize } = await signInWithGoogle(fixture, { sub: "g-new", email: "New.Reader@Example.test", name: "New Reader" });

  expect(callback.status).toBe(302);
  expect(callback.headers.get("location")).toBe("/wiki/page");
  const cookie = sessionCookie(callback)!;
  expect(cookie).toBeDefined();
  expect(await sessionUser(fixture, cookie)).toMatchObject({ email: "new.reader@example.test", name: "New Reader" });
  // PKCE: the code exchange carries the verifier whose challenge went to Google.
  expect(exchanges[0]!.get("code_verifier")).toBeTruthy();
  expect(exchanges[0]!.get("redirect_uri")).toBe(authorize.searchParams.get("redirect_uri"));
});

test("Google automatically links an existing account with a Google-hosted email", async () => {
  const fixture = await createFixture({ passwordGate: true });
  const email = "reader@gmail.com";
  const password = "old-reader-password";
  const passwordSalt = createPasswordSalt();
  await fixture.t.run((ctx) => ctx.db.patch(fixture.ids.reader, {
    email, passwordSalt, passwordHash: hashPassword(password, passwordSalt),
  }));
  const oldSession = cookieFor(fixture, "reader");
  expect((await sessionUser(fixture, oldSession))?._id).toBe(fixture.ids.reader);

  const account = { sub: "g-reader", email };
  const { callback } = await signInWithGoogle(fixture, account);
  expect(callback.headers.get("location")).toBe("/wiki/page");
  const cookie = sessionCookie(callback)!;
  expect(await sessionUser(fixture, cookie)).toMatchObject({ _id: fixture.ids.reader, googleLinked: true });
  expect(await sessionUser(fixture, oldSession)).toBeNull();

  const passwordSignin = await handleAuthSigninRequest(
    jsonRequest("/api/auth/signin", { email, password }), fixture.client, SITE,
  );
  expect(passwordSignin.status).toBe(401);
  const staleSession = await fixture.service.mutation(api.users.createSession, {
    siteSlug: SITE, userId: fixture.ids.reader, passwordUserUpdatedAt: 1,
    tokenHash: "stale-password-credential", expiresAt: Date.now() + 3600_000,
  });
  expect(staleSession).toBeNull();

  const again = await signInWithGoogle(fixture, account);
  expect((await sessionUser(fixture, sessionCookie(again.callback)!))?._id).toBe(fixture.ids.reader);
  expect((await sessionUser(fixture, cookie))?._id).toBe(fixture.ids.reader);
});

test("linking a third-party email still requires the matching account session", async () => {
  const fixture = await createFixture({ passwordGate: false });
  const account = { sub: "g-reader", email: "reader@local.test" };
  const signedOut = await signInWithGoogle(fixture, account);
  expect(signedOut.callback.headers.get("location")).toContain("auth_error=link_required");
  expect(sessionCookie(signedOut.callback)).toBeUndefined();
  const wrongAccount = await signInWithGoogle(fixture, account, { cookie: cookieFor(fixture, "care"), link: true });
  expect(wrongAccount.callback.headers.get("location")).toContain("auth_error=link_email_mismatch");
  expect(sessionCookie(wrongAccount.callback)).toBeUndefined();

  const { callback } = await signInWithGoogle(fixture, account, { cookie: cookieFor(fixture, "reader"), link: true });
  const user = await sessionUser(fixture, sessionCookie(callback)!);
  expect(user?._id).toBe(fixture.ids.reader);
  expect((await fixture.service.query(api.users.getByEmailForAuth, { siteSlug: SITE, email: account.email }))?.passwordHash).toBe("x");

  // Signing in again finds the user by Google subject even after an email change.
  const again = await signInWithGoogle(fixture, { sub: "g-reader", email: "reader.renamed@local.test" });
  expect((await sessionUser(fixture, sessionCookie(again.callback)!))?._id).toBe(fixture.ids.reader);
});

test("an email linked to another Google account is refused", async () => {
  const fixture = await createFixture({ passwordGate: false });
  await signInWithGoogle(fixture, { sub: "g-first", email: "reader@local.test" }, { cookie: cookieFor(fixture, "reader"), link: true });
  const { callback } = await signInWithGoogle(fixture, { sub: "g-second", email: "reader@local.test" });
  expect(callback.headers.get("location")).toContain("auth_error=account_conflict");
  expect(sessionCookie(callback)).toBeUndefined();
});

test("on a gated site a new account needs the gate, but an existing account does not", async () => {
  const fixture = await createFixture({ passwordGate: true });
  const denied = await signInWithGoogle(fixture, { sub: "g-stranger", email: "stranger@example.test" });
  expect(denied.callback.headers.get("location")).toBe("/wiki/page?reader-action=signin&auth_error=gate_required");
  expect(sessionCookie(denied.callback)).toBeUndefined();
  expect(await fixture.service.query(api.users.getByEmailForAuth, { siteSlug: SITE, email: "stranger@example.test" })).toBeNull();

  const account = { sub: "g-care", email: "care@local.test" };
  await signInWithGoogle(fixture, account, { cookie: cookieFor(fixture, "care"), link: true });
  const existing = await signInWithGoogle(fixture, account);
  expect((await sessionUser(fixture, sessionCookie(existing.callback)!))?._id).toBe(fixture.ids.care);
});

test("a forged or missing state is rejected before any code exchange", async () => {
  const fixture = await createFixture({ passwordGate: false });
  let exchanged = false;
  globalThis.fetch = (async () => {
    exchanged = true;
    return Response.json({});
  }) as unknown as typeof fetch;
  const callback = await handleGoogleAuthCallbackRequest(
    new Request(`${ORIGIN}/api/auth/google/callback?code=c&state=forged`),
    fixture.client,
    SITE,
  );
  expect(callback.headers.get("location")).toBe("/?reader-action=signin&auth_error=invalid_state");
  expect(exchanged).toBe(false);
});

test("the start route refuses an off-site redirect", async () => {
  const fixture = await createFixture({ passwordGate: false });
  const { callback } = await signInWithGoogle(fixture, { sub: "g-x", email: "x@example.test" }, { redirect: "//evil.example/steal" });
  expect(callback.headers.get("location")).toBe("/");
});

test("only an address hosted by Google receives the email-based role grant", async () => {
  const fixture = await createFixture({ passwordGate: false });
  await fixture.t.run((ctx) => ctx.db.patch(fixture.ids.role, { emailPatterns: ["*@hospital.test"] }));
  const search = async (account: GoogleAccount) => {
    const { callback } = await signInWithGoogle(fixture, account);
    const response = await handleToolsRequest(
      jsonRequest("/api/tools", { tool: "search_wiki", args: { query: SECRET_BODY } }, sessionCookie(callback)!),
      fixture.client,
      SITE,
    );
    return JSON.stringify(await response.json());
  };
  expect(await search({ sub: "g-doc", email: "new.doctor@hospital.test", hd: "hospital.test" })).toContain("private/care-team-notes");
  expect(await search({ sub: "g-external", email: "external@hospital.test" })).not.toContain("private/care-team-notes");
});

test("WIKI_PASSWORD_AUTH=0 turns email and password sign-in off", async () => {
  const fixture = await createFixture({ passwordGate: false });
  process.env.WIKI_PASSWORD_AUTH = "0";
  const signin = await handleAuthSigninRequest(
    jsonRequest("/api/auth/signin", { email: "reader@local.test", password: "x" }), fixture.client, SITE);
  expect(signin.status).toBe(410);
  const signup = await handleAuthSignupRequest(
    jsonRequest("/api/auth/signup", { email: "new@example.test", password: "a-long-password" }), fixture.client, SITE);
  expect(signup.status).toBe(410);
});
