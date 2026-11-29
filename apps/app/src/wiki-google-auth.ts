import { backendHref } from "./wiki-utils";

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

export function googleSignInError(search: string) {
  const code = new URLSearchParams(search).get("auth_error");
  return code ? GOOGLE_SIGN_IN_ERRORS[code] ?? "Google sign-in failed. Please try again." : "";
}

export function signInWithGoogle(link = false) {
  const url = new URL(window.location.href);
  url.searchParams.delete("reader-action");
  url.searchParams.delete("auth_error");
  window.location.assign(
    backendHref("/api/auth/google", {
      redirect: `${url.pathname}${url.search}${url.hash}`,
      ...(link ? { link: "1" } : {}),
    }),
  );
}
