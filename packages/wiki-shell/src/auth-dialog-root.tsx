import { createDialogController, Dialog } from "@oncobase/ui/dialog";
import { type ComponentType, lazy, Suspense, useState } from "react";
import type {
  WikiActionsMenuAuthInput,
  WikiActionsMenuAuthMode,
  WikiActionsMenuUser,
  WikiAuthProviders,
} from "./actions-menu.tsx";

export const DEFAULT_AUTH_PROVIDERS: WikiAuthProviders = { password: true };

export type WikiAuthDialogProps = {
  /** Connects an external DialogTrigger and returns focus to it when the dialog closes. */
  controller?: ReturnType<typeof createDialogController>;
  authProviders?: WikiAuthProviders;
  initialError?: string;
  initialMode: WikiActionsMenuAuthMode;
  onAuthSubmit?: (input: WikiActionsMenuAuthInput) => Promise<WikiActionsMenuUser>;
  onClose?: () => void;
  onGoogleSignIn?: () => void;
  onSessionChange?: (user: WikiActionsMenuUser | null) => void;
  /** Omit when a DialogTrigger opens the dialog through the controller. */
  open?: boolean;
};

export type AuthDialogContentProps = Omit<WikiAuthDialogProps, "authProviders" | "controller" | "onClose" | "open"> & {
  authProviders: WikiAuthProviders;
  close: () => void;
  open: boolean;
};

const LazyAuthDialogContent = lazy(() =>
  import("./auth-dialog.tsx").then(({ WikiAuthDialogContent }) => ({ default: WikiAuthDialogContent })),
);

export function AuthDialogRoot({
  Content,
  controller,
  open,
  onClose,
  authProviders = DEFAULT_AUTH_PROVIDERS,
  ...contentProps
}: WikiAuthDialogProps & { Content: ComponentType<AuthDialogContentProps> }) {
  const [ownController] = useState(createDialogController);
  const [triggerOpen, setTriggerOpen] = useState(false);
  const [visited, setVisited] = useState(false);
  const dialog = controller ?? ownController;
  const isOpen = open ?? triggerOpen;
  // After first use, the SDK needs the content mounted through close so
  // animations and focus restoration can finish.
  if (isOpen && !visited) setVisited(true);

  return (
    <Dialog
      controller={dialog}
      open={open}
      onOpenChange={(next) => {
        setTriggerOpen(next);
        if (!next) onClose?.();
      }}
    >
      {isOpen || visited ? (
        <Suspense fallback={null}>
          <Content {...contentProps} authProviders={authProviders} open={isOpen} close={() => dialog.close()} />
        </Suspense>
      ) : null}
    </Dialog>
  );
}

export function WikiAuthDialog(props: WikiAuthDialogProps) {
  return <AuthDialogRoot {...props} Content={LazyAuthDialogContent} />;
}
