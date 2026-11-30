"use client";

import { createContext, useContext, useMemo, type ComponentType, type ReactNode } from "react";
import { resolveChatCopy } from "./copy";
import type { ChatDictationConfig } from "./dictation";
import { createChatRoutes, type ChatRouteConfig, type ChatRoutes } from "./routes";
import type {
  ChatConvexApi,
  ChatCopy,
  ChatMarkdownRenderer,
  ChatMessageAction,
  ChatSourceExtractor,
  ChatToolCallRenderer,
  ResolvedChatCopy,
} from "./types";

interface ChatRuntimeValue {
  apiPath: string;
  convexApi: ChatConvexApi;
  copy: ResolvedChatCopy;
  routes: ChatRoutes;
  siteSlug?: string;
  storageKeyPrefix: string;
  LinkComponent?: ComponentType<{
    children: ReactNode;
    className?: string;
    href: string;
    title?: string;
  }>;
  MarkdownRenderer?: ChatMarkdownRenderer;
  ToolCallRenderer?: ChatToolCallRenderer;
  MessageAction?: ChatMessageAction;
  extractSources?: ChatSourceExtractor;
  onWikiEdited?: (event: { slug: string; revision?: number }) => void;
  /** Adds a microphone button to the composer. Keep the object stable. */
  dictation?: ChatDictationConfig;
}

const ChatRuntimeContext = createContext<ChatRuntimeValue | null>(null);

export function ChatRuntimeProvider({
  apiPath = "/api/chat",
  children,
  convexApi,
  copy,
  routes,
  siteSlug,
  storageKeyPrefix = "chat",
  LinkComponent,
  MarkdownRenderer,
  ToolCallRenderer,
  MessageAction,
  extractSources,
  onWikiEdited,
  dictation,
}: {
  apiPath?: string;
  children: ReactNode;
  convexApi: ChatConvexApi;
  copy?: ChatCopy;
  routes?: ChatRouteConfig;
  siteSlug?: string;
  storageKeyPrefix?: string;
  LinkComponent?: ComponentType<{
    children: ReactNode;
    className?: string;
    href: string;
    title?: string;
  }>;
  MarkdownRenderer?: ChatMarkdownRenderer;
  ToolCallRenderer?: ChatToolCallRenderer;
  MessageAction?: ChatMessageAction;
  extractSources?: ChatSourceExtractor;
  onWikiEdited?: (event: { slug: string; revision?: number }) => void;
  dictation?: ChatDictationConfig;
}) {
  const resolvedCopy = useMemo(() => resolveChatCopy(copy), [copy]);
  const resolvedRoutes = useMemo(() => createChatRoutes(routes), [routes]);

  const value = useMemo<ChatRuntimeValue>(() => ({
    apiPath,
    convexApi,
    copy: resolvedCopy,
    routes: resolvedRoutes,
    siteSlug,
    storageKeyPrefix,
    LinkComponent,
    MarkdownRenderer,
    ToolCallRenderer,
    MessageAction,
    extractSources,
    onWikiEdited,
    dictation,
  }), [apiPath, convexApi, resolvedCopy, resolvedRoutes, siteSlug, storageKeyPrefix,
    LinkComponent, MarkdownRenderer, ToolCallRenderer, MessageAction, extractSources, onWikiEdited, dictation]);

  return (
    <ChatRuntimeContext.Provider value={value}>
      {children}
    </ChatRuntimeContext.Provider>
  );
}

export function useChatRuntime(): ChatRuntimeValue {
  const value = useContext(ChatRuntimeContext);
  if (!value) {
    throw new Error("Chat components must be wrapped in <ChatRuntimeProvider>.");
  }
  return value;
}
