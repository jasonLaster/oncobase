import type { ConvexHttpClient } from "convex/browser";
import { createWikiGateSession, matchesWikiPasswordHash } from "@oncobase/wiki-content/gate-session";
import { api } from "../../convex/_generated/api.js";
import type { Id } from "../../convex/_generated/dataModel.js";
import { safeLocalRedirect } from "../../src/safe-redirect.js";
import { isAdminSessionUser } from "../admin-auth.js";
import {
  type PasswordGateEntry,
  authedCookieName,
  gateSessionSecret,
  gateVersionForConfig,
  getRequestPasswordGateConfig,
  getSessionUser,
  hasValidAuthCookie,
  passwordHashForSite,
  sessionTokenFromRequest,
  withSiteSlug,
} from "../reader-access";
import {
  USER_SESSION_COOKIE,
  USER_SESSION_TTL_MS,
  createPasswordSalt,
  createSessionToken,
  hashPassword as hashUserPassword,
  hashSessionToken,
  normalizeEmail,
  verifyPassword as verifyUserPassword,
} from "../user-auth";
import {
  GoogleSignInError,
  clearGoogleFlowCookieHeader,
  createGoogleOAuthFlow,
  exchangeGoogleCode,
  googleAuthorizeUrl,
  googleFlowCookieHeader,
  googleFlowFromCookie,
  googleOAuthConfig,
  googleRedirectUri,
  sameSecret,
  verifyGoogleIdToken,
} from "../google-oauth";
import { publicSessionUser } from "./common";

export const GATE_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;

/**
 * Email and password accounts sit beside Google sign-in; `WIKI_PASSWORD_AUTH=0`
 * turns them off for a Google-only deployment.
 */
export function passwordAuthEnabled(env: Record<string, string | undefined> = process.env) {
  return env.WIKI_PASSWORD_AUTH !== "0";
}

/** The account sign-in methods this deployment offers, for the client. */
function authProviders(request: Request) {
  return {
    google: googleOAuthConfig() !== null && googleRedirectUri(request) !== null,
    password: passwordAuthEnabled(),
  };
}

function passwordAuthDisabledResponse() {
  return Response.json(
    { error: "Email and password sign-in is turned off; continue with Google" },
    { status: 410, headers: { "Cache-Control": "private, no-store" } },
  );
}

/**
 * Whether this request may create a new account: on a gated site only a
 * reader who has passed the site password gate can.
 */
async function accountCreationAccess(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
): Promise<"allowed" | "gate-required" | "unavailable"> {
  let gateConfig: PasswordGateEntry;
  try {
    gateConfig = await getRequestPasswordGateConfig(request, client, siteSlug);
  } catch {
    return "unavailable";
  }
  if (gateConfig.enabled && !(await hasValidAuthCookie(request, client, siteSlug, gateConfig))) {
    return "gate-required";
  }
  return "allowed";
}

export function sessionCookieHeader(token: string) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${USER_SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(USER_SESSION_TTL_MS / 1000)}${secure}`;
}

export function clearSessionCookieHeader() {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${USER_SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
}

export async function validatePassword(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
  password: string,
) {
  const config = await getRequestPasswordGateConfig(request, client, siteSlug);
  if (
    config.passwordHash &&
    await matchesWikiPasswordHash(password, config.passwordHash)
  ) {
    return config;
  }
  if (
    await matchesWikiPasswordHash(
      password,
      passwordHashForSite(siteSlug),
    )
  ) {
    return config;
  }
  if (!config.passwordHash && !config.enabled) {
    return config;
  }
  return null;
}

export async function authCookieHeader(
  siteSlug: string,
  config: Pick<PasswordGateEntry, "enabled" | "passwordHash">,
) {
  const secret = gateSessionSecret();
  if (!secret) throw new Error("WIKI_GATE_SESSION_SECRET is not configured");
  const token = await createWikiGateSession({
    gateVersion: gateVersionForConfig(siteSlug, config),
    secret,
    siteSlug,
    ttlSeconds: GATE_SESSION_TTL_SECONDS,
  });
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${authedCookieName(siteSlug)}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${GATE_SESSION_TTL_SECONDS}${secure}`;
}

export async function handleLoginRequest(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  const url = new URL(request.url);

  if (request.method === "GET") {
    const redirect = safeLocalRedirect(url.searchParams.get("redirect"));
    const signInUrl = new URL("/sign-in", request.url);
    signInUrl.searchParams.set("redirect", redirect);
    return new Response(null, {
      status: 302,
      headers: {
        "Cache-Control": "private, no-store",
        Location: signInUrl.toString(),
        Vary: "Cookie, Host",
      },
    });
  }

  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      {
        status: 405,
        headers: { Allow: "GET, POST" },
      },
    );
  }

  const body: unknown = await request.json().catch(() => undefined);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json(
      { error: "Invalid JSON body" },
      { status: 400, headers: { "Cache-Control": "private, no-store" } },
    );
  }
  const password = typeof (body as { password?: unknown }).password === "string"
    ? (body as { password: string }).password
    : undefined;
  const validation = password
    ? await validatePassword(request, client, siteSlug, password)
    : null;
  if (validation) {
    try {
      return Response.json(
        { ok: true },
        {
          headers: {
            "Cache-Control": "private, no-store",
            "Set-Cookie": await authCookieHeader(
              siteSlug,
              validation,
            ),
            Vary: "Cookie, Host",
          },
        },
      );
    } catch {
      return Response.json(
        { error: "Password gate session is not configured" },
        {
          status: 503,
          headers: {
            "Cache-Control": "private, no-store",
            Vary: "Cookie, Host",
          },
        },
      );
    }
  }

  return Response.json(
    { error: "Invalid password" },
    {
      status: 401,
      headers: {
        "Cache-Control": "private, no-store",
        Vary: "Cookie, Host",
      },
    },
  );
}

async function createUserSession(
  client: ConvexHttpClient,
  siteSlug: string,
  userId: Id<"users">,
  { expiresAt = Date.now() + USER_SESSION_TTL_MS, passwordUserUpdatedAt }:
    { expiresAt?: number; passwordUserUpdatedAt?: number } = {},
) {
  const token = createSessionToken();
  const session = await client.mutation(
    api.users.createSession,
    withSiteSlug(siteSlug, {
      userId,
      tokenHash: hashSessionToken(token),
      expiresAt,
      passwordUserUpdatedAt,
    }),
    { skipQueue: true },
  );
  return session === null ? null : token;
}

export async function createUserSessionResponse(
  client: ConvexHttpClient,
  siteSlug: string,
  user: { _id: Id<"users">; email: string; name?: string | null },
  passwordUserUpdatedAt?: number,
) {
  const token = await createUserSession(client, siteSlug, user._id, { passwordUserUpdatedAt });
  if (!token) return Response.json({ error: "Invalid email or password" }, { status: 401 });

  return Response.json(
    { ok: true, user: publicSessionUser(user) },
    {
      headers: {
        "Cache-Control": "private, no-store",
        "Set-Cookie": sessionCookieHeader(token),
        Vary: "Cookie, Host",
      },
    },
  );
}

export async function handleAuthSessionRequest(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  if (request.method !== "GET") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { Allow: "GET" } },
    );
  }

  const user = await getSessionUser(request, client, siteSlug);
  const isAdmin = user ? await isAdminSessionUser(client, siteSlug, user) : false;
  return Response.json(
    { user: user ? {
      ...publicSessionUser({ ...user, isAdmin }),
      _id: user._id,
      createdAt: user.createdAt,
      googleLinked: user.googleLinked,
    } : null, authProviders: authProviders(request) },
    {
      headers: {
        "Cache-Control": "private, no-store",
        Vary: "Cookie, Host",
      },
    },
  );
}

export async function handleAuthSigninRequest(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { Allow: "POST" } },
    );
  }
  if (!passwordAuthEnabled()) return passwordAuthDisabledResponse();

  const body = (await request.json().catch(() => null)) as {
    email?: string;
    password?: string;
  } | null;
  const email = normalizeEmail(body?.email ?? "");
  const password = body?.password ?? "";
  if (!email || !password) {
    return Response.json({ error: "Email and password are required" }, { status: 400 });
  }

  const user = await client.query(
    api.users.getByEmailForAuth,
    withSiteSlug(siteSlug, { email }),
  );
  if (
    !user ||
    !user.passwordSalt ||
    !user.passwordHash ||
    !verifyUserPassword(password, user.passwordSalt, user.passwordHash)
  ) {
    return Response.json({ error: "Invalid email or password" }, { status: 401 });
  }

  return createUserSessionResponse(client, siteSlug, user, user.updatedAt);
}

export async function handleAuthSignupRequest(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { Allow: "POST" } },
    );
  }

  if (!passwordAuthEnabled()) return passwordAuthDisabledResponse();

  const creation = await accountCreationAccess(request, client, siteSlug);
  if (creation === "unavailable") {
    return Response.json(
      { error: "Unable to verify signup access" },
      {
        status: 503,
        headers: {
          "Cache-Control": "private, no-store",
          Vary: "Cookie, Host",
        },
      },
    );
  }
  if (creation === "gate-required") {
    return Response.json(
      { error: "Password gate access is required to create an account" },
      {
        status: 403,
        headers: {
          "Cache-Control": "private, no-store",
          Vary: "Cookie, Host",
        },
      },
    );
  }

  const body = (await request.json().catch(() => null)) as {
    email?: string;
    name?: string;
    password?: string;
  } | null;
  const email = normalizeEmail(body?.email ?? "");
  const password = body?.password ?? "";
  const name = body?.name?.trim() || undefined;

  if (!email || !email.includes("@")) {
    return Response.json({ error: "A valid email is required" }, { status: 400 });
  }
  if (password.length < 8) {
    return Response.json({ error: "Password must be at least 8 characters" }, { status: 400 });
  }

  const passwordSalt = createPasswordSalt();
  const passwordHash = hashUserPassword(password, passwordSalt);

  try {
    const userId = await client.mutation(
      api.users.create,
      withSiteSlug(siteSlug, {
        email,
        name,
        passwordHash,
        passwordSalt,
      }),
      { skipQueue: true },
    );
    return createUserSessionResponse(client, siteSlug, { _id: userId, email, name: name ?? null });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Unable to create account" },
      { status: 400 },
    );
  }
}

export const SIGN_OUT_CLEAR_SITE_DATA = '"cache"';

export async function handleAuthSignoutRequest(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  if (request.method !== "POST") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { Allow: "POST" } },
    );
  }

  // A cookie session, or a bearer access token (which this revokes).
  const token = sessionTokenFromRequest(request);
  if (token) {
    await client.mutation(
      api.users.deleteSession,
      withSiteSlug(siteSlug, { tokenHash: hashSessionToken(token) }),
      { skipQueue: true },
    );
  }

  return Response.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "private, no-store",
        // P11: versioned private pages and files are cached for a year. Drop
        // them from this browser's HTTP cache with the session. Not
        // "storage": that would also erase theme and UI preferences and every
        // public reader store; the client deletes the session's OPFS store.
        "Clear-Site-Data": SIGN_OUT_CLEAR_SITE_DATA,
        "Set-Cookie": clearSessionCookieHeader(),
        Vary: "Cookie, Host",
      },
    },
  );
}

const NO_STORE_REDIRECT_HEADERS = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie, Host",
} as const;

/**
 * Back to `redirect` with the sign-in dialog open on an error, so the reader
 * lands where they started and sees why sign-in failed.
 */
function googleErrorLocation(request: Request, redirect: string, code: string) {
  const target = new URL(redirect, request.url);
  target.searchParams.set("reader-action", "signin");
  target.searchParams.set("auth_error", code);
  return `${target.pathname}${target.search}${target.hash}`;
}

function redirectResponse(location: string, cookies: string[]) {
  const headers = new Headers(NO_STORE_REDIRECT_HEADERS);
  headers.set("Location", location);
  for (const cookie of cookies) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

/** `GET /api/auth/google?redirect=/path`: start Google sign-in. */
export async function handleGoogleAuthStartRequest(
  request: Request,
  _client: ConvexHttpClient,
  _siteSlug: string,
) {
  if (request.method !== "GET") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { Allow: "GET" } },
    );
  }
  const url = new URL(request.url);
  const redirect = safeLocalRedirect(url.searchParams.get("redirect"));
  const config = googleOAuthConfig();
  const redirectUri = googleRedirectUri(request);
  if (!config || !redirectUri) {
    return redirectResponse(googleErrorLocation(request, redirect, "google_unavailable"), []);
  }
  const flow = createGoogleOAuthFlow(redirect, url.searchParams.get("link") === "1");
  const authorizeUrl = googleAuthorizeUrl(config, redirectUri, flow);
  return redirectResponse(authorizeUrl.toString(), [googleFlowCookieHeader(flow)]);
}

/** `GET /api/auth/google/callback`: finish Google sign-in and start a session. */
export async function handleGoogleAuthCallbackRequest(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  if (request.method !== "GET") {
    return Response.json(
      { error: "Method not allowed" },
      { status: 405, headers: { Allow: "GET" } },
    );
  }
  const url = new URL(request.url);
  const flow = googleFlowFromCookie(request.headers.get("cookie") ?? "");
  const clearFlow = clearGoogleFlowCookieHeader();
  const redirect = safeLocalRedirect(flow?.redirect);
  const fail = (code: string) =>
    redirectResponse(googleErrorLocation(request, redirect, code), [clearFlow]);

  const state = url.searchParams.get("state");
  if (!flow || !state || !sameSecret(state, flow.state)) return fail("invalid_state");
  // The reader declined consent or Google refused the request.
  if (url.searchParams.get("error")) return fail("google_denied");
  const code = url.searchParams.get("code");
  if (!code) return fail("invalid_state");
  const config = googleOAuthConfig();
  const redirectUri = googleRedirectUri(request);
  if (!config || !redirectUri) return fail("google_unavailable");

  let identity;
  try {
    const idToken = await exchangeGoogleCode(config, { code, redirectUri, verifier: flow.verifier });
    identity = verifyGoogleIdToken(idToken, { clientId: config.clientId, nonce: flow.nonce });
  } catch (error) {
    return fail(error instanceof GoogleSignInError ? error.code : "exchange_failed");
  }

  const creation = await accountCreationAccess(request, client, siteSlug);
  if (creation === "unavailable") return fail("unavailable");

  let user;
  try {
    const existingSession = flow.link ? await getSessionUser(request, client, siteSlug) : null;
    if (flow.link && !existingSession) return fail("link_required");
    user = await client.mutation(
      api.users.signInWithGoogle,
      withSiteSlug(siteSlug, {
        googleSubject: identity.subject,
        email: identity.email,
        authoritativeEmail: identity.authoritativeEmail,
        name: identity.name,
        allowCreate: creation === "allowed",
        linkUserId: existingSession?._id,
      }),
      { skipQueue: true },
    );
  } catch {
    return fail("unavailable");
  }
  if (user.error) return fail(user.error);

  try {
    const token = await createUserSession(client, siteSlug, user.userId);
    if (!token) return fail("unavailable");
    return redirectResponse(redirect, [clearFlow, sessionCookieHeader(token)]);
  } catch {
    return fail("unavailable");
  }
}

/** Access tokens last a year; sign-out with the token revokes it early. */
export const ACCESS_TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 365;

/**
 * POST {email, password} -> a bearer access token for API and MCP clients.
 * The token is an account session (same table, same access) that is returned
 * in the body instead of a cookie. It also passes the site password gate.
 */
export async function handleAccessTokenRequest(
  request: Request,
  client: ConvexHttpClient,
  siteSlug: string,
) {
  const headers = { "Cache-Control": "private, no-store" };
  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405, headers: { ...headers, Allow: "POST" } });
  }
  const body = (await request.json().catch(() => null)) as { email?: unknown; password?: unknown } | null;
  const email = normalizeEmail(typeof body?.email === "string" ? body.email : "");
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password) {
    return Response.json({ error: "Email and password are required" }, { status: 400, headers });
  }
  const user = await client.query(api.users.getByEmailForAuth, withSiteSlug(siteSlug, { email }));
  if (!user?.passwordSalt || !user.passwordHash || !verifyUserPassword(password, user.passwordSalt, user.passwordHash)) {
    return Response.json({ error: "Invalid email or password" }, { status: 401, headers });
  }
  const expiresAt = Date.now() + ACCESS_TOKEN_TTL_MS;
  const token = await createUserSession(client, siteSlug, user._id, { expiresAt, passwordUserUpdatedAt: user.updatedAt });
  if (!token) return Response.json({ error: "Invalid email or password" }, { status: 401, headers });
  const origin = new URL(request.url).origin;
  return Response.json({
    token,
    tokenType: "Bearer",
    expiresAt: new Date(expiresAt).toISOString(),
    user: publicSessionUser(user),
    mcpUrl: `${origin}/api/mcp`,
    toolsUrl: `${origin}/api/tools`,
    revoke: { method: "POST", url: `${origin}/api/auth/signout`, header: "Authorization: Bearer <token>" },
  }, { headers });
}
