import { ChatRuntimeProvider } from "@oncobase/chat/runtime";
import { wikiChatDictation } from "./dictation-vocabulary";
import { wikiChatCopy } from "@oncobase/wiki-content";
import {
  WikiChatMessageAction,
  WikiChatToolRenderer,
  extractWikiChatSources,
} from "@oncobase/wiki-shell/wiki-chat";
import { PROD_CONVEX_FALLBACK_URL } from "@oncobase/wiki-content/convex-url";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { Suspense, lazy, useEffect, useMemo, type ReactNode } from "react";
import { Link } from "react-router";
import { api } from "../../convex/_generated/api.js";
import { publishChatPerfSnapshot } from "../observability";
import { REFRESH_MANIFEST_EVENT } from "../sync/events";
import { useWikiSession } from "../wiki-context";
import { hrefForSlug } from "../wiki-utils";
import { ChatImage } from "./chat-image";
import { fetchWikiConvexToken } from "./convex-token";

let convexClient: ConvexReactClient | null = null;


function convexUrl() {
  return (
    import.meta.env.VITE_CONVEX_URL ??
    import.meta.env.VITE_NEXT_PUBLIC_CONVEX_URL ??
    PROD_CONVEX_FALLBACK_URL
  );
}

function getConvexClient() {
  const url = convexUrl();
  if (!convexClient || convexClient.url !== url) {
    convexClient = new ConvexReactClient(url);
    convexClient.setAuth(() => fetchWikiConvexToken());
  }
  return convexClient;
}

function ChatLink({
  children,
  className,
  href,
  title,
}: {
  children: ReactNode;
  className?: string;
  href: string;
  title?: string;
}) {
  return (
    <Link className={className} title={title} to={href}>
      {children}
    </Link>
  );
}

// ChatProviders is part of the eager reader shell (the mobile navigation
// renders the chat sheet through it), so pulling WikiMarkdown in statically
// would drag react-markdown and its remark/vfile graph into the shell bundle.
// Chat transcripts only need the renderer once a conversation is on screen.
export const loadChatMarkdown = () => import("@oncobase/wiki-markdown/browser");
const LazyWikiMarkdown = lazy(() =>
  loadChatMarkdown().then((module) => ({ default: module.WikiMarkdown })),
);

function ChatMarkdownRenderer({
  content,
  disableAnchors,
}: {
  content: string;
  disableAnchors?: boolean;
  isStreaming?: boolean;
}) {
  const fallback = <div className="wiki-markdown"><p className="whitespace-pre-wrap">{content}</p></div>;
  return (
    <Suspense fallback={fallback}>
      <LazyWikiMarkdown
        content={content}
        loadingFallback={fallback}
        disableAnchors={disableAnchors}
        ImageComponent={ChatImage}
        LinkComponent={({ href = "", children, ...props }) => (
          <Link to={hrefForSlug(href.replace(/^\/+/, ""))} {...props}>
            {children}
          </Link>
        )}
        resolveLinkHref={(href) => {
          if (!href) return href;
          if (href.startsWith("/wiki/") || href.startsWith("/sources/") || href.startsWith("/about/")) {
            return href;
          }
          return href;
        }}
      />
    </Suspense>
  );
}

function ChatRuntime({ children }: { children: ReactNode }) {
  const identity = useWikiSession();
  useEffect(() => {
    const publish = () => {
      if (window.__CHAT_PERF__?.events) {
        publishChatPerfSnapshot(window.__CHAT_PERF__.events);
      }
    };
    publish();
    const timer = window.setInterval(publish, 1000);
    return () => window.clearInterval(timer);
  }, []);
  const routes = useMemo(
    () => ({
      newChatPath: "/chat",
      archivedPath: "/chat/archived",
      conversationPath: (conversationId: string) => `/chat/${conversationId}`,
      conversationUrl: (conversationId: string, origin: string) =>
        `${origin}/chat/${conversationId}`,
      matchConversationId: (pathname: string) => {
        const match = pathname.match(/^\/chat\/([^/?#]+)$/);
        const id = match?.[1] ?? null;
        return id && id !== "archived" ? id : null;
      },
    }),
    [],
  );

  return (
    <ChatRuntimeProvider
      apiPath="/api/chat"
      convexApi={{ conversations: api.conversations }}
      copy={wikiChatCopy}
      LinkComponent={ChatLink}
      MarkdownRenderer={ChatMarkdownRenderer}
      ToolCallRenderer={WikiChatToolRenderer}
      MessageAction={WikiChatMessageAction}
      routes={routes}
      extractSources={extractWikiChatSources}
      dictation={wikiChatDictation}
      onWikiEdited={() => {
        window.dispatchEvent(new Event(REFRESH_MANIFEST_EVENT));
      }}
      siteSlug={identity?.siteSlug}
      storageKeyPrefix="wiki-vite-chat"
    >
      {children}
    </ChatRuntimeProvider>
  );
}

export function ChatProviders({ children }: { children: ReactNode }) {
  return (
    <ConvexProvider client={getConvexClient()}>
      <ChatRuntime>{children}</ChatRuntime>
    </ConvexProvider>
  );
}
