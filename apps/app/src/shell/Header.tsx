import { clearStartupSnapshot } from "../bootstrap/reader-startup-cache";
import type { WikiScope } from "@oncobase/wiki-content";
import {
  WikiActionsMenu,
  WikiAuthDialog,
  WikiToast,
  WIKI_AUTH_DIALOG_EVENT,
  applyWikiTheme,
  cycleWikiThemePreference,
  getWikiThemePreference,
  createCommandPaletteChords,
  subscribeWikiSystemTheme,
  subscribeWikiThemePreference,
  wikiThemeLabel,
  type WikiActionsMenuAuthInput,
  type WikiActionsMenuAuthMode,
  type WikiActionsMenuProps,
  type WikiActionsMenuUser,
  type WikiAuthProviders,
} from "@oncobase/wiki-shell";
import {
  Suspense,
  createContext,
  lazy,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { useShortcut } from "@oncobase/ui/shortcuts";
import { useLocation, useNavigate } from "react-router";
import { backendHref, returnToHref } from "../wiki-utils";
import { requestSessionCacheCleanup, shutDownAndWipeReaderStores } from "../livestore/cache-retirement";
import { safeLocalStorage, safeSessionStorage } from "@oncobase/safe-storage";
import { useReaderStoreKit } from "../bootstrap/reader-queries";
import { useWikiSession, useWikiIdentityPending } from "../wiki-context";
import type { PaletteMode } from "./CommandPalette";
import { emit, on } from "../reader-bus";
import type {} from "../bootstrap/reader-shortcuts";

const loadCommandPalette = () => import("./CommandPalette");
const CommandPalette = lazy(() =>
  loadCommandPalette().then((module) => ({
    default: module.CommandPalette,
  })),
);

export function openCommandPalette(mode: PaletteMode = "pages") {
  emit("open-command-palette", mode);
}

export function HeaderCommandPaletteHost() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>("pages");
  const [PreparedPalette, setPreparedPalette] = useState<typeof import("./CommandPalette").CommandPalette | null>(null);

  useEffect(() => {
    // Fetch the split chunk once the interactive shell is mounted, before the
    // first shortcut. Mounting the palette still waits for an explicit request.
    // A speculative failure must not break the reader; lazy loading retains the
    // normal asset recovery path when the user actually opens the palette.
    let cancelled = false;
    void loadCommandPalette().then(module => {
      if (!cancelled) setPreparedPalette(() => module.CommandPalette);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const openPalette = useCallback((mode: PaletteMode) => {
    setPaletteMode(mode);
    setPaletteOpen(true);
  }, []);

  useEffect(() => on("open-command-palette", openPalette), [openPalette]);

  useEffect(() => {
    const early = window.__wikiReaderShortcuts;
    const shortcuts = early?.controller ?? createCommandPaletteChords({});
    const openSignIn = () => window.dispatchEvent(new CustomEvent(WIKI_AUTH_DIALOG_EVENT, { detail: { mode: "signin" } }));
    shortcuts.setHandlers({
      onFiles: () => openPalette("pages"),
      onOutline: () => openPalette("outline"),
      onAction: () => openPalette("actions"),
      onSignIn: openSignIn,
    });
    delete window.__wikiReaderShortcuts;
    if (early?.pending === "signin") openSignIn();
    else if (early?.pending) openCommandPalette(early.pending);
    return shortcuts.dispose;
  }, [openPalette]);

  useShortcut("mod+shift+d", () => openPalette("debug"), { description: "Open the debug palette" });

  const Palette = PreparedPalette ?? CommandPalette;
  return (
    <>
      <WikiToast />
      {paletteOpen ? (
        <Suspense fallback={null}>
          <Palette
            key={paletteMode}
            open={paletteOpen}
            initialMode={paletteMode}
            onOpenChange={setPaletteOpen}
          />
        </Suspense>
      ) : null}
    </>
  );
}

const GOOGLE_SIGN_IN_ERRORS: Record<string, string> = {
  account_conflict: "This email is linked to another Google account.",
  email_missing: "Google did not share your email address.",
  email_unverified: "Verify your email in Google and try again.",
  gate_required: "Enter the site password to create an account.",
  google_denied: "Google sign-in was cancelled.",
  google_unavailable: "Google sign-in is unavailable on this site.",
  link_required: "Sign in with your password, then choose Connect Google in the account menu.",
  link_email_mismatch: "Choose the Google account with the same email address.",
};

/** A sign-in asked for before the reader mounted: the pre-JS shortcut queue or `?reader-action=signin`. */
export function startupSignInRequested(pending: string | null | undefined, search: string) {
  return pending === "signin" || new URLSearchParams(search).get("reader-action") === "signin";
}

const noSubscription = () => () => {};
const serverStartupSignIn = () => false;

export function HeaderAuthDialogHost() {
  const { authProviders, setSessionUser, signInWithGoogle, submitAuth } = useWikiViteAuth();
  const [initialError] = useState(() => {
    if (typeof window === "undefined") return "";
    const code = new URLSearchParams(window.location.search).get("auth_error");
    return code ? GOOGLE_SIGN_IN_ERRORS[code] ?? "Google sign-in failed. Please try again." : "";
  });
  // A startup sign-in request, captured once per mount as data (it renders
  // nothing itself). A client render opens the dialog in its first render, as
  // before; a server render, and a client hydrating one, start closed (the
  // server snapshot) and open right after.
  const [startupRequest] = useState(() => typeof window !== "undefined" &&
    startupSignInRequested(window.__wikiReaderShortcuts?.pending, location.search));
  const startupSignIn = useSyncExternalStore(noSubscription, () => startupRequest, serverStartupSignIn);
  const [startupDismissed, setStartupDismissed] = useState(false);
  const [requestedOpen, setAuthDialogOpen] = useState(false);
  const authDialogOpen = requestedOpen || (startupSignIn && !startupDismissed);
  const [authMode, setAuthMode] =
    useState<WikiActionsMenuAuthMode>("signin");

  useEffect(() => {
    const onOpenAuthDialog = (event: Event) => {
      const customEvent = event as CustomEvent<{
        mode?: WikiActionsMenuAuthMode;
      }>;
      setAuthMode(customEvent.detail?.mode ?? "signin");
      setAuthDialogOpen(true);
    };

    window.addEventListener(WIKI_AUTH_DIALOG_EVENT, onOpenAuthDialog);
    return () =>
      window.removeEventListener(WIKI_AUTH_DIALOG_EVENT, onOpenAuthDialog);
  }, []);

  return (
    <WikiAuthDialog
      authProviders={authProviders}
      initialError={initialError}
      initialMode={authMode}
      onAuthSubmit={submitAuth}
      onGoogleSignIn={signInWithGoogle}
      onClose={() => { setAuthDialogOpen(false); setStartupDismissed(true); }}
      onSessionChange={setSessionUser}
      open={authDialogOpen}
    />
  );
}

const WikiAuthContext = createContext<ReturnType<typeof useWikiAuthState> | null>(null);

export function WikiAuthProvider({ children }: { children: ReactNode }) {
  const auth = useWikiAuthState();
  return <WikiAuthContext.Provider value={auth}>{children}</WikiAuthContext.Provider>;
}

export function useWikiViteAuth() {
  const auth = useContext(WikiAuthContext);
  if (!auth) throw new Error("Wiki authentication must be read inside WikiAuthProvider");
  return auth;
}

function useWikiAuthState() {
  const [sessionUser, setSessionUser] = useState<WikiActionsMenuUser | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  // Both until the session response says otherwise; a response without
  // `authProviders` comes from a server that predates Google sign-in.
  const [authProviders, setAuthProviders] = useState<WikiAuthProviders>({ google: true, password: true });
  const identityPending = useWikiIdentityPending();
  const accountPending = identityPending;

  useEffect(() => {
    let cancelled = false;
    let requestVersion = 0;

    async function loadSession() {
      const version = ++requestVersion;
      setSessionLoading(true);
      try {
        const response = await fetch(backendHref("/api/auth/session"), {
          credentials: "same-origin",
        });
        const data = await response.json();
        if (!cancelled && version === requestVersion) {
          setSessionUser(data.user ?? null);
          setAuthProviders(data.authProviders ?? { password: true });
        }
      } catch {
        if (!cancelled && version === requestVersion) setSessionUser(null);
      } finally {
        if (!cancelled && version === requestVersion) setSessionLoading(false);
      }
    }

    loadSession();
    const onSessionChange = () => loadSession();
    window.addEventListener("wiki-auth-session-change", onSessionChange);
    return () => {
      cancelled = true;
      window.removeEventListener("wiki-auth-session-change", onSessionChange);
    };
  }, []);

  const parseAuthResponse = useCallback(async (response: Response) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(typeof data.error === "string" ? data.error : "Something went wrong");
    }
    return data as { user?: WikiActionsMenuUser };
  }, []);

  const submitAuth = useCallback(async (input: WikiActionsMenuAuthInput) => {
    const response = await fetch(
      backendHref(input.mode === "signup" ? "/api/auth/signup" : "/api/auth/signin"),
      {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          input.mode === "signup"
            ? { name: input.name, email: input.email, password: input.password }
            : { email: input.email, password: input.password },
        ),
      },
    );
    const data = await parseAuthResponse(response);
    if (!data.user) throw new Error("The server did not return a user session");
    window.dispatchEvent(new CustomEvent("wiki-auth-session-change"));
    return data.user;
  }, [parseAuthResponse]);

  const signInWithGoogle = useCallback((link = false) => {
    const url = new URL(window.location.href);
    url.searchParams.delete("reader-action");
    url.searchParams.delete("auth_error");
    window.location.assign(
      backendHref("/api/auth/google", {
        redirect: `${url.pathname}${url.search}${url.hash}`,
        ...(link ? { link: "1" } : {}),
      }),
    );
  }, []);

  const signOut = useCallback(async () => {
    clearStartupSnapshot();
    await fetch(backendHref("/api/auth/signout"), {
      method: "POST",
      credentials: "same-origin",
    });
    window.dispatchEvent(new CustomEvent("wiki-auth-session-change"));
  }, []);

  return useMemo(() => ({
    accountPending,
    authProviders,
    sessionLoading,
    sessionUser,
    setSessionUser,
    signInWithGoogle,
    signOut,
    submitAuth,
  }), [accountPending, authProviders, sessionLoading, sessionUser, signInWithGoogle, signOut, submitAuth]);
}

export function ViteActionsMenu({ trigger }: { trigger?: WikiActionsMenuProps["trigger"] } = {}) {
  const { authProviders, sessionLoading, sessionUser, setSessionUser, signInWithGoogle, signOut, submitAuth } =
    useWikiViteAuth();
  const preference = useSyncExternalStore(
    subscribeWikiThemePreference,
    getWikiThemePreference,
    () => null,
  );
  const currentTheme = useSyncExternalStore<"dark" | "light">(
    useCallback(
      (callback: () => void) =>
        subscribeWikiSystemTheme(() => {
          applyWikiTheme();
          callback();
        }),
      [],
    ),
    applyWikiTheme,
    () => "light",
  );
  const location = useLocation();
  const navigate = useNavigate();
  const identity = useWikiSession();
  const readerStore = useReaderStoreKit()?.store;
  const returnTo = returnToHref(location.pathname, location.search, location.hash);
  const scope = (() => {
    const urlScope = new URLSearchParams(location.search).get("scope");
    if (urlScope === "session" || urlScope === "public") return urlScope;
    return safeLocalStorage.getItem("wiki-vite-scope") === "session" ? "session" : "public";
  })();

  return (
    <WikiActionsMenu
      adminHref="/admin"
      align="start"
      currentTheme={currentTheme}
      downloadFullHref={backendHref("/api/download", { type: "full", scope })}
      downloadMarkdownHref={backendHref("/api/download", { type: "markdown", scope })}
      hideSignedOutAccountActions
      authProviders={authProviders}
      onAuthSubmit={submitAuth}
      onGoogleSignIn={signInWithGoogle}
      onNavigate={(href) => {
        const url = new URL(href, window.location.href);
        if (url.origin === window.location.origin) {
          navigate(`${url.pathname}${url.search}${url.hash}`);
          return;
        }
        window.location.assign(url);
      }}
      onOpenCommandPalette={() => openCommandPalette("actions")}
      onSessionChange={setSessionUser}
      onSignOut={async () => {
        try {
          await signOut();
        } catch (error) {
          // The server session may still be active. Reload to show the truth
          // instead of leaving an unhandled rejection and a stale menu.
          console.warn("[wiki-vite] sign-out failed", error);
          window.location.reload();
          return;
        }
        if (identity?.siteSlug) {
          requestSessionCacheCleanup(
            safeLocalStorage,
            identity.siteSlug,
          );
        }
        safeLocalStorage.setItem("wiki-vite-scope", "public");
        // The server's Clear-Site-Data: "cache" empties the HTTP cache; the
        // reader's OPFS copy goes here, before the page leaves, whether or
        // not the browser honored that header (P11).
        await shutDownAndWipeReaderStores({
          store: readerStore,
          origin: window.location.origin,
          siteSlug: identity?.siteSlug,
          sessionStorage: safeSessionStorage,
        });
        window.location.reload();
      }}
      onThemeToggle={cycleWikiThemePreference}
      searchHref={backendHref("/search", { returnTo })}
      sessionLoading={sessionLoading}
      sessionUser={sessionUser}
      textSearchHref={backendHref("/search", { returnTo, tab: "text" })}
      sideOffset={4}
      themeLabel={wikiThemeLabel(preference)}
      trigger={trigger}
    />
  );
}

function scopeHref(pathname: string, search: string, hash: string, scope: WikiScope) {
  const params = new URLSearchParams(search);
  params.set("scope", scope);
  return `${pathname}?${params.toString()}${hash}`;
}

export function ScopeSwitcher({
  hash,
  pathname,
  scope,
  search,
}: {
  hash: string;
  pathname: string;
  scope: WikiScope;
  search: string;
}) {
  return (
    <div className="scope-switcher" data-test-id="scope-switcher" aria-label="Reader cache scope">
      <a
        className={scope === "public" ? "active" : ""}
        href={scopeHref(pathname, search, hash, "public")}
        onClick={() => safeLocalStorage.setItem("wiki-vite-scope", "public")}
      >
        Public
      </a>
      <a
        className={scope === "session" ? "active" : ""}
        href={scopeHref(pathname, search, hash, "session")}
        onClick={() => safeLocalStorage.setItem("wiki-vite-scope", "session")}
      >
        Session
      </a>
    </div>
  );
}
