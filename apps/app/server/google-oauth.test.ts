import { describe, expect, test } from "bun:test";
import {
  GOOGLE_OAUTH_COOKIE,
  createGoogleOAuthFlow,
  googleAuthorizeUrl,
  googleFlowCookieHeader,
  googleFlowFromCookie,
  googleOAuthConfig,
  googleRedirectUri,
  verifyGoogleIdToken,
} from "./google-oauth";
import { fakeIdToken } from "./google-oauth.fixture";

const CLIENT_ID = "client-123.apps.googleusercontent.com";

const validClaims = (nonce: string) => ({
  iss: "https://accounts.google.com",
  aud: CLIENT_ID,
  sub: "google-sub-1",
  email: "Reader@Example.test",
  email_verified: true,
  name: " Reader Person ",
  nonce,
  exp: Math.floor(Date.now() / 1000) + 3600,
});

describe("google oauth", () => {
  test("is configured only with both a client id and secret", () => {
    expect(googleOAuthConfig({})).toBeNull();
    expect(googleOAuthConfig({ GOOGLE_OAUTH_CLIENT_ID: CLIENT_ID })).toBeNull();
    expect(googleOAuthConfig({ GOOGLE_OAUTH_CLIENT_ID: CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET: "s" }))
      .toEqual({ clientId: CLIENT_ID, clientSecret: "s" });
  });

  test("the authorize URL asks for an OIDC code with PKCE, state and nonce", () => {
    const flow = createGoogleOAuthFlow("/wiki/page");
    const url = googleAuthorizeUrl({ clientId: CLIENT_ID, clientSecret: "s" }, "https://wiki.test/api/auth/google/callback", flow);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      redirect_uri: "https://wiki.test/api/auth/google/callback",
      response_type: "code",
      scope: "openid email profile",
      state: flow.state,
      nonce: flow.nonce,
      code_challenge_method: "S256",
    });
    // The verifier itself never leaves the server.
    expect(url.toString()).not.toContain(flow.verifier);
  });

  test("a pinned callback only enables sign-in on the registered origin", () => {
    const request = new Request("https://reader.example/api/auth/google?redirect=/");
    expect(googleRedirectUri(request, {})).toBe("https://reader.example/api/auth/google/callback");
    expect(googleRedirectUri(request, { GOOGLE_OAUTH_REDIRECT_URI: "https://reader.example/api/auth/google/callback" }))
      .toBe("https://reader.example/api/auth/google/callback");
    expect(googleRedirectUri(request, { GOOGLE_OAUTH_REDIRECT_URI: "https://other.example/api/auth/google/callback" }))
      .toBeNull();
  });

  test("the flow cookie round-trips and rejects malformed values", () => {
    const flow = createGoogleOAuthFlow("/a?b=c#d");
    const header = googleFlowCookieHeader(flow);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Path=/api/auth/google");
    const cookie = header.split(";")[0]!;
    expect(googleFlowFromCookie(`other=1; ${cookie}`)).toEqual(flow);
    expect(googleFlowFromCookie(`${GOOGLE_OAUTH_COOKIE}=not-json`)).toBeNull();
    expect(googleFlowFromCookie("")).toBeNull();
  });

  test("a valid ID token yields the normalized identity", () => {
    expect(verifyGoogleIdToken(fakeIdToken(validClaims("n1")), { clientId: CLIENT_ID, nonce: "n1" }))
      .toEqual({ subject: "google-sub-1", email: "reader@example.test", authoritativeEmail: false, name: "Reader Person" });
  });

  test.each([
    ["issuer", { iss: "https://evil.example" }, "invalid_token"],
    ["audience", { aud: "someone-else" }, "invalid_token"],
    ["expiry", { exp: Math.floor(Date.now() / 1000) - 3600 }, "invalid_token"],
    ["nonce", { nonce: "replayed" }, "invalid_token"],
    ["unverified email", { email_verified: false }, "email_unverified"],
    ["missing email", { email: undefined }, "email_missing"],
  ])("rejects a token with a bad %s", (_label, override, code) => {
    const token = fakeIdToken({ ...validClaims("n1"), ...override });
    expect(() => verifyGoogleIdToken(token, { clientId: CLIENT_ID, nonce: "n1" })).toThrow(
      expect.objectContaining({ code }),
    );
  });
});
