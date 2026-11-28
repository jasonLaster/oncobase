import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Google sign-in (OpenID Connect authorization-code flow with PKCE).
 *
 * The flow's state, nonce, PKCE verifier and post-sign-in redirect live in a
 * short-lived HttpOnly cookie scoped to the callback path, so no server-side
 * state table is needed. The ID token comes straight from Google's token
 * endpoint over TLS, which OIDC Core §3.1.3.7 accepts in place of checking its
 * signature; its issuer, audience, expiry, nonce and `email_verified` are
 * still checked.
 */

export const GOOGLE_AUTHORIZE_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export const GOOGLE_OAUTH_COOKIE = "wiki_google_oauth";
export const GOOGLE_OAUTH_COOKIE_PATH = "/api/auth/google";
export const GOOGLE_OAUTH_FLOW_TTL_SECONDS = 10 * 60;
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback";

export type GoogleOAuthConfig = { clientId: string; clientSecret: string };

export function googleOAuthConfig(env: Record<string, string | undefined> = process.env): GoogleOAuthConfig | null {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** The callback URL registered with Google; `GOOGLE_OAUTH_REDIRECT_URI` overrides the request origin. */
export function googleRedirectUri(request: Request, env: Record<string, string | undefined> = process.env) {
  const override = env.GOOGLE_OAUTH_REDIRECT_URI?.trim();
  const callback = new URL(GOOGLE_CALLBACK_PATH, request.url);
  // OAuth cookies are scoped to the host where the browser starts sign-in.
  // A deployment can pin the callback to the one host registered with Google.
  return !override || override === callback.href ? callback.href : null;
}

export type GoogleOAuthFlow = {
  state: string;
  nonce: string;
  verifier: string;
  redirect: string;
  link?: boolean;
};

const base64Url = (bytes: Buffer) => bytes.toString("base64url");

export function createGoogleOAuthFlow(redirect: string, link = false): GoogleOAuthFlow {
  return {
    state: base64Url(randomBytes(32)),
    nonce: base64Url(randomBytes(32)),
    verifier: base64Url(randomBytes(48)),
    redirect,
    ...(link ? { link } : {}),
  };
}

export function googleAuthorizeUrl(config: GoogleOAuthConfig, redirectUri: string, flow: GoogleOAuthFlow) {
  const url = new URL(GOOGLE_AUTHORIZE_ENDPOINT);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", flow.state);
  url.searchParams.set("nonce", flow.nonce);
  url.searchParams.set("code_challenge", base64Url(createHash("sha256").update(flow.verifier).digest()));
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  return url;
}

function secureSuffix() {
  return process.env.NODE_ENV === "production" ? "; Secure" : "";
}

export function googleFlowCookieHeader(flow: GoogleOAuthFlow) {
  const value = base64Url(Buffer.from(JSON.stringify(flow)));
  return `${GOOGLE_OAUTH_COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=${GOOGLE_OAUTH_COOKIE_PATH}; Max-Age=${GOOGLE_OAUTH_FLOW_TTL_SECONDS}${secureSuffix()}`;
}

export function clearGoogleFlowCookieHeader() {
  return `${GOOGLE_OAUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=${GOOGLE_OAUTH_COOKIE_PATH}; Max-Age=0${secureSuffix()}`;
}

export function googleFlowFromCookie(cookieHeader: string): GoogleOAuthFlow | null {
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name !== GOOGLE_OAUTH_COOKIE) continue;
    try {
      const flow = JSON.parse(Buffer.from(rest.join("="), "base64url").toString("utf8")) as Partial<GoogleOAuthFlow>;
      if (
        typeof flow.state === "string" &&
        typeof flow.nonce === "string" &&
        typeof flow.verifier === "string" &&
        typeof flow.redirect === "string"
      ) {
        return flow as GoogleOAuthFlow;
      }
    } catch {
      // Fall through: a malformed cookie is no flow.
    }
    return null;
  }
  return null;
}

export function sameSecret(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export type GoogleIdentity = {
  subject: string;
  email: string;
  authoritativeEmail: boolean;
  name?: string;
};

export class GoogleSignInError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** Decode and check an ID token received directly from Google's token endpoint. */
export function verifyGoogleIdToken(
  idToken: string,
  { clientId, nonce, now = Date.now() }: { clientId: string; nonce: string; now?: number },
): GoogleIdentity {
  const [, payload] = idToken.split(".");
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(payload ?? "", "base64url").toString("utf8"));
  } catch {
    throw new GoogleSignInError("invalid_token", "Google returned an unreadable ID token");
  }
  if (typeof claims.iss !== "string" || !GOOGLE_ISSUERS.has(claims.iss)) {
    throw new GoogleSignInError("invalid_token", "ID token issuer is not Google");
  }
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.includes(clientId)) {
    throw new GoogleSignInError("invalid_token", "ID token was issued for another client");
  }
  // Allow a minute of clock skew.
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now - 60_000) {
    throw new GoogleSignInError("invalid_token", "ID token has expired");
  }
  if (typeof claims.nonce !== "string" || !sameSecret(claims.nonce, nonce)) {
    throw new GoogleSignInError("invalid_token", "ID token nonce does not match");
  }
  if (typeof claims.sub !== "string" || !claims.sub) {
    throw new GoogleSignInError("invalid_token", "ID token has no subject");
  }
  if (typeof claims.email !== "string" || !claims.email.includes("@")) {
    throw new GoogleSignInError("email_missing", "Google did not share an email address");
  }
  if (claims.email_verified !== true && claims.email_verified !== "true") {
    throw new GoogleSignInError("email_unverified", "Your Google account's email is not verified");
  }
  const name = typeof claims.name === "string" && claims.name.trim() ? claims.name.trim() : undefined;
  const email = claims.email.trim().toLowerCase();
  // Google verifies third-party addresses at enrollment. Only Gmail and
  // Workspace claims prove current ownership for an email-based role grant.
  const authoritativeEmail = email.endsWith("@gmail.com") || (typeof claims.hd === "string" && Boolean(claims.hd));
  return { subject: claims.sub, email, authoritativeEmail, name };
}

export async function exchangeGoogleCode(
  config: GoogleOAuthConfig,
  { code, redirectUri, verifier }: { code: string; redirectUri: string; verifier: string },
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      code_verifier: verifier,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await response.json().catch(() => null)) as { id_token?: unknown } | null;
  if (!response.ok || typeof body?.id_token !== "string") {
    throw new GoogleSignInError("exchange_failed", "Google sign-in could not be completed");
  }
  return body.id_token;
}
