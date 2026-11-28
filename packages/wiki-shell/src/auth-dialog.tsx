import { Button } from "@oncobase/ui/button";
import { DialogContent, DialogDescription, DialogTitle } from "@oncobase/ui/dialog";
import { Field, FieldLabel } from "@oncobase/ui/field";
import { Input } from "@oncobase/ui/input";
import { PasswordInput, PasswordInputControl, PasswordInputToggle } from "@oncobase/ui/password-input";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { WikiActionsMenuAuthMode } from "./actions-menu.tsx";
import type { AuthDialogContentProps } from "./auth-dialog-root.tsx";
import { cn } from "./utils.ts";

function Icon({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <svg
      aria-hidden="true"
      className={cn("wiki-shell-actions-icon", className)}
      fill="none"
      height="16"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
      viewBox="0 0 24 24"
      width="16"
    >
      {children}
    </svg>
  );
}
function EyeIcon({ visible }: { visible: boolean }) {
  return visible ? (
    <Icon>
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="m2 2 20 20" />
    </Icon>
  ) : (
    <Icon>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  );
}

function GoogleIcon() {
  return <img src="/google-sign-in.svg" alt="" width={18} height={18} />;
}

export function WikiAuthDialogContent({
  authProviders,
  close,
  initialError = "",
  initialMode,
  onAuthSubmit,
  onGoogleSignIn,
  onSessionChange,
  open,
}: AuthDialogContentProps) {
  const [mode, setMode] = useState<WikiActionsMenuAuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(initialError);
  const [pending, setPending] = useState(false);
  const [openedFor, setOpenedFor] = useState({ open, initialMode });
  const reset = () => {
    setMode(initialMode);
    setError(initialError);
  };

  if (openedFor.open !== open || openedFor.initialMode !== initialMode) {
    setOpenedFor({ open, initialMode });
    if (open) reset();
  }
  useEffect(() => {
    // Back from Google's consent screen restores this page from the
    // back/forward cache with the Google button still pending.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const showGoogle = Boolean(authProviders.google && onGoogleSignIn);
  const showPassword = Boolean(authProviders.password);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!onAuthSubmit) return;

    setPending(true);
    setError("");

    try {
      const user = await onAuthSubmit({ email, mode, name, password });
      onSessionChange?.(user);
      setPassword("");
      close();
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : "Something went wrong");
    } finally {
      setPending(false);
    }
  };

  const switchMode = (nextMode: WikiActionsMenuAuthMode) => {
    setMode(nextMode);
    setError("");
  };

  return (
  <DialogContent
    className="wiki-shell-actions-dialog"
    data-test-id="wiki-auth-dialog"
    initialFocus={showGoogle ? "[data-auth-google]" : undefined}
  >
    <DialogTitle className="wiki-shell-sr-only">
      {mode === "signin" ? "Sign in" : "Sign up"}
    </DialogTitle>
    <DialogDescription className="wiki-shell-sr-only">
      {mode === "signin" ? "Sign in to your account." : "Create an account."}
    </DialogDescription>

    <div className="wiki-shell-actions-auth-layout">
      <div className="wiki-shell-actions-auth-content">
        <div className="wiki-shell-actions-auth-inner">
          <div className="wiki-shell-actions-dialog-header">
            <h2>{mode === "signin" ? "Welcome back" : "Create your account"}</h2>
            <p>
              {mode === "signin"
                ? "Sign in to comment and view additional content."
                : "Join the wiki to comment and follow the work."}
            </p>
          </div>

          {showGoogle ? (
            <Button
              className="wiki-shell-actions-auth-submit wiki-shell-actions-auth-google"
              data-auth-google=""
              disabled={pending}
              type="button"
              onClick={() => {
                setPending(true);
                onGoogleSignIn?.();
              }}
            >
              <GoogleIcon />
              Continue with Google
            </Button>
          ) : null}
          {error ? <p className="wiki-shell-actions-auth-error" role="alert">{error}</p> : null}
          {showGoogle && showPassword ? (
            <div className="wiki-shell-actions-auth-divider" role="separator">
              <span>or use email</span>
            </div>
          ) : null}
          {showPassword ? (
            <form className={cn("wiki-shell-actions-auth-form", showGoogle && "wiki-shell-actions-auth-form-secondary")} onSubmit={submit}>
              {mode === "signup" ? (
                <Field className="wiki-shell-actions-auth-field">
                  <FieldLabel>Name</FieldLabel>
                  <Input
                    autoComplete="name"
                    id="auth-name"
                    placeholder="Your name"
                    type="text"
                    value={name}
                    onValueChange={setName}
                  />
                </Field>
              ) : null}
              <Field className="wiki-shell-actions-auth-field">
                <FieldLabel>Email</FieldLabel>
                <Input
                  autoComplete="email"
                  id="auth-email"
                  placeholder="you@example.com"
                  required
                  type="email"
                  value={email}
                  onValueChange={setEmail}
                />
              </Field>
              <Field className="wiki-shell-actions-auth-field">
                <FieldLabel>Password</FieldLabel>
                <PasswordInput
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  className="wiki-shell-actions-auth-password"
                  required
                  value={password}
                  onValueChange={setPassword}
                >
                  <PasswordInputControl id="auth-password" placeholder="Your password" />
                  <PasswordInputToggle
                    aria-label="Show password"
                    className="wiki-shell-actions-auth-password-toggle"
                  >
                    {(state) => <EyeIcon visible={state.visible} />}
                  </PasswordInputToggle>
                </PasswordInput>
              </Field>
              <Button className="wiki-shell-actions-auth-submit" disabled={pending} type="submit">
                {pending
                  ? mode === "signup"
                    ? "Signing up..."
                    : "Signing in..."
                  : mode === "signup"
                    ? "Sign up"
                    : "Sign in"}
              </Button>
              <Button
                className="wiki-shell-actions-auth-switch"
                onClick={() => switchMode(mode === "signin" ? "signup" : "signin")}
              >
                {mode === "signin"
                  ? "Need an account? Sign up"
                  : "Already have an account? Sign in"}
              </Button>
            </form>
          ) : null}
          {!showGoogle && !showPassword ? (
            <p className="wiki-shell-actions-auth-error" role="alert">Sign-in is not available right now.</p>
          ) : null}
        </div>
      </div>

      <div className="wiki-shell-actions-auth-art" aria-hidden="true">
        <img
          alt=""
          className="wiki-shell-actions-auth-art-light"
          draggable={false}
          height={900}
          src="/auth-wiki-cartoon-light.png"
          width={900}
        />
        <img
          alt=""
          className="wiki-shell-actions-auth-art-dark"
          draggable={false}
          height={900}
          src="/auth-wiki-cartoon-dark.png"
          width={900}
        />
      </div>
    </div>
  </DialogContent>
  );
}
