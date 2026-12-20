import { publishScope } from "./lib/publishRetirement";
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { pathologySlideFields, pathologyRegionValidator } from "./lib/pathologyModel";

// Multi-tenant migration: every tenant-owned row carries an optional
// siteId. It is optional during the Diana backfill window — operator
// migration code populates it for legacy rows. New writes always set
// it. Search and vector indexes include siteId in filterFields so
// ranking does not leak across sites.
//
// The "siteSlug" handle is the human-readable one used everywhere
// outside Convex (host resolution, blob keys, cache tags); inside
// Convex we use the Id<"sites"> for joins.

export default defineSchema({
  pathologySlides: defineTable({
    siteId: v.id("sites"), ...pathologySlideFields,
    createdAt: v.number(), updatedAt: v.number(), deletedAt: v.optional(v.number()),
  }).index("by_site_slide", ["siteId", "slideId"]),
  pathologyRegions: defineTable({
    siteId: v.id("sites"), slideId: v.string(), sourceSha256: v.string(),
    regions: v.array(pathologyRegionValidator), version: v.number(), updatedAt: v.number(),
  }).index("by_site_slide", ["siteId", "slideId"]),
  // One row per manifest build (see shared/manifest-telemetry.ts), kept 7
  // days for the weekly publish review; Vercel logs keep only ~1 day.
  manifestBuildEvents: defineTable({
    siteSlug: v.string(), startedAt: v.number(), queuedAt: v.optional(v.number()), revision: v.number(), clientTraceId: v.optional(v.string()),
    durationMs: v.number(), incremental: v.boolean(), attempt: v.optional(v.number()), changedDocuments: v.optional(v.number()), changedAssets: v.optional(v.number()),
    strategyReason: v.optional(v.string()), outcome: v.string(), failureStage: v.string(), phases: v.record(v.string(), v.number()),
    // W1: format v3 builds and the shadow comparison. Counts and enums only.
    format: v.optional(v.number()), strategy: v.optional(v.string()), counts: v.optional(v.record(v.string(), v.number())),
    shadowMatch: v.optional(v.boolean()), shadowSection: v.optional(v.string()),
  }).index("by_started", ["startedAt"]),
  publishChanges: defineTable({ siteId: v.id("sites"), runId: v.string(), kind: v.union(v.literal("document"), v.literal("asset")), key: v.string() })
    .index("by_run_kind_key", ["siteId", "runId", "kind", "key"]),
  sites: defineTable({
    slug: v.string(),
    name: v.string(),
    ownerEmail: v.string(),
    status: v.union(v.literal("active"), v.literal("archived")),
    domains: v.array(v.string()),
    publishTokenHash: v.string(),
    publishTokenHashes: v.optional(v.array(v.string())),
    publishTokens: v.optional(
      v.array(
        v.object({
          id: v.string(),
          name: v.string(),
          hash: v.string(),
          createdAt: v.number(),
          revokedAt: v.optional(v.number()),
        }),
      ),
    ),
    config: v.object({
      title: v.optional(v.string()),
      description: v.optional(v.string()),
      enableChat: v.boolean(),
      enableComments: v.boolean(),
      enableDownloads: v.boolean(),
      passwordGate: v.boolean(),
      passwordHash: v.optional(v.string()),
      redirects: v.optional(
        v.array(v.object({ from: v.string(), to: v.string() })),
      ),
      piiPatterns: v.optional(v.array(v.string())),
      previewSeedSlugs: v.optional(v.array(v.string())),
      exclusions: v.optional(v.array(v.string())),
      // W1 chunked manifest rollout: 2 (default, absent), "shadow" (build v2
      // and v3, compare, serve v2) or 3 (v3 only). See convex/lib/manifestRoot.ts.
      manifestFormat: v.optional(v.union(v.literal(2), v.literal("shadow"), v.literal(3))),
    }),
    liveblocksWorkspaceId: v.optional(v.string()),
    liveblocksSecretKey: v.optional(v.string()),
    liveblocksPublicKey: v.optional(v.string()),
    quotas: v.object({
      monthlyOpenAITokens: v.number(),
      blobBytes: v.number(),
    }),
    monthlyTokensUsed: v.optional(v.number()),
    manifestRevision: v.optional(v.number()),
    // Bumped in the same transaction as every change to who can read what
    // (roles, rules, assignments, membership, the site gate, the metadata
    // source). Missing means 0. See convex/lib/accessRevision.ts.
    accessRevision: v.optional(v.number()),
    manifestBuildQueuedAt: v.optional(v.number()),
    manifestBuildGeneration: v.optional(v.number()),
    manifestSnapshot: v.optional(v.object({
      revision: v.number(),
      formatVersion: v.number(),
      hash: v.string(),
      storageId: v.id("_storage"),
    })),
    // W1 (format v3): the installed manifest root. The root body stays in
    // `manifestRoots`, off this hot row. A separate build lease from v2's.
    manifestRoot: v.optional(v.object({ metadataRedacted: v.optional(v.boolean()), revision: v.number(), rootVersion: v.number(), rootHash: v.string(), rootId: v.id("manifestRoots") })),
    manifestRootBuildQueuedAt: v.optional(v.number()),
    manifestRootBuildGeneration: v.optional(v.number()),
    lastPublishedAt: v.optional(v.number()),
    lastPublishStatus: v.optional(v.string()),
    lastPublishError: v.optional(v.string()),
    publishLockUntil: v.optional(v.number()),
    publishRunId: v.optional(v.string()),
    // Missing means an older run: conservatively invalidate at completion.
    publishRunChanged: v.optional(v.boolean()),
    publishJournalVersion: v.optional(v.literal(1)),
    publishScope: v.optional(publishScope),
    archivedAt: v.optional(v.number()),
    // Set by documentMeta:backfillBatch once every document of this site has a
    // documentMeta row. Until then metadata readers use `documents` directly.
    documentMetaReadyAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_domains", ["domains"])
    .index("by_liveblocks_workspace", ["liveblocksWorkspaceId"]),

  documents: defineTable({
    siteId: v.optional(v.id("sites")),
    slug: v.string(),
    title: v.string(),
    content: v.string(),
    rawContent: v.optional(v.string()),
    // True when PII redaction left the body unchanged, so `content` is also
    // the raw source and no duplicate `rawContent` copy is stored.
    contentIsRaw: v.optional(v.boolean()),
    tags: v.array(v.string()),
    contentHash: v.optional(v.string()),
    sizeBytes: v.optional(v.number()),
    sensitiveInclude: v.optional(v.array(v.string())),
    // Recipe version that produced contentHash. Lets /begin
    // distinguish content edits from hash-format upgrades; absent
    // for legacy rows that pre-date this field.
    hashFunctionVersion: v.optional(v.number()),
    embedding: v.optional(v.array(v.float64())),
    embeddingHash: v.optional(v.string()),
    description: v.optional(v.string()),
    sensitive: v.optional(v.boolean()),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_slug", ["slug"])
    .index("by_site_slug", ["siteId", "slug"])
    .index("by_site_sensitive_slug", ["siteId", "sensitive", "slug"])
    .index("by_site_deleted_sensitive_slug", ["siteId", "deletedAt", "sensitive", "slug"])
    // `sensitive` and `deletedAt` let a search exclude restricted and deleted
    // rows in the index, before they cost result slots and whole-row reads.
    .searchIndex("search_content", {
      searchField: "content",
      filterFields: ["siteId", "slug", "tags", "sensitive", "deletedAt"],
    })
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["siteId", "sensitive", "deletedAt"],
    })
    .vectorIndex("by_embedding", {
      vectorField: "embedding",
      dimensions: 1536,
      filterFields: ["siteId"],
    }),

  // Body-free projection of `documents` (see convex/lib/documentMeta.ts).
  // Convex reads whole rows, so metadata queries against `documents` also read
  // content, rawContent and the embedding. Every documents write keeps this
  // row in sync in the same transaction; rows exist only for site-scoped
  // documents. Field semantics (including undefined vs false/0) mirror the
  // source row so the copied indexes partition identically.
  documentMeta: defineTable({
    siteId: v.id("sites"),
    documentId: v.id("documents"),
    slug: v.string(),
    title: v.string(),
    tags: v.array(v.string()),
    description: v.optional(v.string()),
    contentHash: v.optional(v.string()),
    hashFunctionVersion: v.optional(v.number()),
    // documents.sizeBytes ?? content.length
    size: v.number(),
    sensitive: v.optional(v.boolean()),
    sensitiveInclude: v.optional(v.array(v.string())),
    hasRawContent: v.boolean(),
    embeddingHash: v.optional(v.string()),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_document", ["documentId"])
    .index("by_site_slug", ["siteId", "slug"])
    .index("by_site_sensitive_slug", ["siteId", "sensitive", "slug"])
    .index("by_site_deleted_sensitive_slug", ["siteId", "deletedAt", "sensitive", "slug"]),

  // Past versions of a page (see convex/lib/documentVersions.ts). The live
  // version stays in `documents`; a row here is the reader-facing (PII-redacted)
  // body a page had before a publish replaced it, or one imported from vault git
  // history. Metadata and body are split so listing a page's history reads no
  // bodies. Unredacted rawContent is never copied here.
  documentVersions: defineTable({
    siteId: v.id("sites"),
    documentId: v.id("documents"),
    slug: v.string(),
    title: v.string(),
    tags: v.array(v.string()),
    sensitive: v.boolean(),
    sensitiveInclude: v.optional(v.array(v.string())),
    // sha256 of the stored body + title, for dedupe across publish and git.
    bodyHash: v.string(),
    size: v.number(),
    // When this version became the live page (publish time or commit time).
    versionAt: v.number(),
    source: v.union(v.literal("publish"), v.literal("git")),
    commitSha: v.optional(v.string()),
    commitMessage: v.optional(v.string()),
    bodyId: v.id("documentVersionBodies"),
    createdAt: v.number(),
  })
    .index("by_site_document_time", ["siteId", "documentId", "versionAt"])
    .index("by_site_document_body", ["siteId", "documentId", "bodyHash"]),

  documentVersionBodies: defineTable({
    siteId: v.id("sites"),
    content: v.string(),
  }),

  pageShares: defineTable({
    siteId: v.id("sites"),
    documentId: v.id("documents"),
    tokenHash: v.string(),
    createdBy: v.id("users"),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_site_token", ["siteId", "tokenHash"])
    .index("by_site_document", ["siteId", "documentId", "revokedAt"]),

  wikiEditProposals: defineTable({
    siteId: v.id("sites"),
    conversationId: v.optional(v.string()),
    ownerKey: v.string(),
    createdByUserId: v.id("users"),
    approvedByUserId: v.optional(v.id("users")),
    slug: v.string(),
    title: v.string(),
    filePath: v.string(),
    branch: v.string(),
    baseFileSha: v.string(),
    baseContentHash: v.string(),
    sensitive: v.boolean(),
    readSensitiveInSession: v.boolean(),
    edits: v.array(v.object({ oldText: v.string(), newText: v.string() })),
    summary: v.string(),
    commitMessage: v.string(),
    redactedDiff: v.string(),
    stats: v.object({ additions: v.number(), deletions: v.number() }),
    // V2 multi-page changeset (optional so existing V1 single-file rows keep working).
    files: v.optional(
      v.array(
        v.object({
          slug: v.string(),
          title: v.string(),
          filePath: v.string(),
          operation: v.union(v.literal("edit"), v.literal("create")),
          baseFileSha: v.optional(v.string()),
          baseContentHash: v.optional(v.string()),
          sensitive: v.boolean(),
          edits: v.array(v.object({ oldText: v.string(), newText: v.string() })),
          newContent: v.optional(v.string()),
          redactedDiff: v.string(),
          stats: v.object({ additions: v.number(), deletions: v.number() }),
          firstChangedHeading: v.optional(v.string()),
        }),
      ),
    ),
    status: v.union(
      v.literal("pending"),
      v.literal("executing"),
      v.literal("committed_pending_publish"),
      v.literal("published"),
      v.literal("rejected"),
      v.literal("failed"),
      v.literal("expired"),
    ),
    executionId: v.optional(v.string()),
    executionLeaseUntil: v.optional(v.number()),
    commitSha: v.optional(v.string()),
    commitUrl: v.optional(v.string()),
    publishedRevision: v.optional(v.number()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_site_status", ["siteId", "status", "updatedAt"])
    .index("by_site_owner", ["siteId", "ownerKey", "createdAt"])
    .index("by_site_conversation", ["siteId", "ownerKey", "conversationId", "createdAt"]),

  // What readers typed into the file palette and which page they opened, for
  // judging palette ranking (scripts/eval-palette-judge.ts). Gated readers only.
  palettePicks: defineTable({
    siteId: v.id("sites"),
    query: v.string(),
    slug: v.string(),
    position: v.number(),
    recommended: v.boolean(),
    recommendedSlugs: v.array(v.string()),
    signedIn: v.boolean(),
    at: v.number(),
  }).index("by_site_at", ["siteId", "at"]),

  pageVisitStats: defineTable({
    siteId: v.id("sites"),
    slug: v.string(),
    priority: v.number(),
    lastVisitedAt: v.number(),
  })
    .index("by_site_slug", ["siteId", "slug"])
    .index("by_site_priority", ["siteId", "priority"]),

  meta: defineTable({
    siteId: v.optional(v.id("sites")),
    key: v.string(),
    value: v.string(),
  })
    .index("by_key", ["key"])
    .index("by_site_key", ["siteId", "key"]),

  pdfAssets: defineTable({
    siteId: v.optional(v.id("sites")),
    path: v.string(),
    blobUrl: v.string(),
    sizeBytes: v.number(),
    contentHash: v.optional(v.string()),
    ownerSlugs: v.optional(v.array(v.string())),
    sensitive: v.optional(v.boolean()),
    sensitiveInclude: v.optional(v.array(v.string())),
    visibilityHash: v.optional(v.string()),
    uploadedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_path", ["path"])
    .index("by_site_path", ["siteId", "path"])
    // The signed-in manifest overlay reads only live rows; tombstones (about
    // 45% of PDF rows on a real site) would otherwise page through it.
    .index("by_site_live_path", ["siteId", "deletedAt", "path"]),

  fileAssets: defineTable({
    siteId: v.optional(v.id("sites")),
    path: v.string(),
    blobUrl: v.string(),
    sizeBytes: v.number(),
    contentHash: v.optional(v.string()),
    ownerSlugs: v.optional(v.array(v.string())),
    sensitive: v.optional(v.boolean()),
    sensitiveInclude: v.optional(v.array(v.string())),
    visibilityHash: v.optional(v.string()),
    uploadedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_path", ["path"])
    .index("by_site_path", ["siteId", "path"])
    // The signed-in manifest overlay lists only live sensitive (and legacy
    // unflagged) files; the public ones come from the public snapshot.
    // Tombstones were 94% of the sensitive rows it read before deletedAt
    // joined the index (26 sequential calls per cold signed-in manifest).
    .index("by_site_sensitive_live_path", ["siteId", "sensitive", "deletedAt", "path"]),

  dicomSeries: defineTable({
    siteId: v.optional(v.id("sites")),
    seriesKey: v.string(),
    label: v.string(),
    relativeDirectory: v.string(),
    modality: v.optional(v.string()),
    studyDescription: v.optional(v.string()),
    seriesDescription: v.optional(v.string()),
    studyDate: v.optional(v.string()),
    seriesNumber: v.optional(v.number()),
    imageCount: v.number(),
    uploadedAt: v.number(),
    updatedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_series_key", ["seriesKey"])
    .index("by_site_series_key", ["siteId", "seriesKey"])
    .index("by_site_updated", ["siteId", "updatedAt"]),

  dicomImages: defineTable({
    siteId: v.optional(v.id("sites")),
    seriesKey: v.string(),
    path: v.string(),
    fileName: v.string(),
    blobUrl: v.string(),
    sizeBytes: v.number(),
    contentHash: v.optional(v.string()),
    instanceNumber: v.optional(v.number()),
    imagePosition: v.optional(v.number()),
    rows: v.optional(v.number()),
    columns: v.optional(v.number()),
    pixelSpacing: v.optional(v.array(v.number())),
    uploadedAt: v.number(),
    deletedAt: v.optional(v.number()),
  })
    .index("by_path", ["path"])
    .index("by_site_path", ["siteId", "path"])
    .index("by_site_series", ["siteId", "seriesKey"]),

  imageAnnotations: defineTable({
    siteId: v.optional(v.id("sites")),
    seriesKey: v.string(),
    imageKey: v.string(),
    imagePath: v.string(),
    annotations: v.array(
      v.object({
        id: v.string(),
        kind: v.union(
          v.literal("arrow"),
          v.literal("circle"),
          v.literal("box"),
          v.literal("ruler"),
          v.literal("text"),
        ),
        x: v.number(),
        y: v.number(),
        width: v.optional(v.number()),
        height: v.optional(v.number()),
        endX: v.optional(v.number()),
        endY: v.optional(v.number()),
        worldStart: v.optional(v.array(v.number())),
        worldEnd: v.optional(v.array(v.number())),
        text: v.optional(v.string()),
        color: v.string(),
        thickness: v.number(),
        fontSize: v.number(),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_site_series", ["siteId", "seriesKey"])
    .index("by_site_image", ["siteId", "seriesKey", "imageKey"]),

  conversations: defineTable({
    siteId: v.optional(v.id("sites")),
    title: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
    archived: v.optional(v.boolean()),
    streamingText: v.optional(v.string()),
    streamingParts: v.optional(v.union(v.string(), v.array(v.any()))),
    streamingUpdatedAt: v.optional(v.number()),
    canceledAt: v.optional(v.number()),
    activeRunId: v.optional(v.string()),
    // sha256 owner key (see convex/lib/conversationAuth.ts). Rows created
    // before per-owner conversations have none and are hidden from browsers.
    ownerKey: v.optional(v.string()),
  })
    .index("by_updated", ["updatedAt"])
    .index("by_site_updated", ["siteId", "updatedAt"])
    .index("by_site_owner_updated", ["siteId", "ownerKey", "updatedAt"]),

  messages: defineTable({
    siteId: v.optional(v.id("sites")),
    conversationId: v.id("conversations"),
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.string(),
    parts: v.optional(v.union(v.string(), v.array(v.any()))),
    disabled: v.optional(v.boolean()),
    createdAt: v.number(),
    messageId: v.optional(v.string()),
  })
    .index("by_conversation", ["conversationId", "createdAt"])
    .index("by_message_id", ["conversationId", "messageId"])
    .index("by_site_conversation", ["siteId", "conversationId", "createdAt"]),

  users: defineTable({
    siteId: v.optional(v.id("sites")),
    email: v.string(),
    name: v.optional(v.string()),
    // Legacy email/password accounts. Google sign-in replaces them; accounts
    // created through Google have neither field.
    passwordHash: v.optional(v.string()),
    passwordSalt: v.optional(v.string()),
    // The Google account (OIDC `sub`) linked to this user.
    googleSubject: v.optional(v.string()),
    // Set once an identity provider has verified `email` (Google sign-in).
    emailVerifiedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_site_email", ["siteId", "email"])
    .index("by_site_google", ["siteId", "googleSubject"]),

  guestNames: defineTable({
    siteId: v.optional(v.id("sites")),
    guestId: v.string(),
    name: v.string(),
    updatedAt: v.number(),
  })
    .index("by_guest_id", ["guestId"])
    .index("by_site_guest", ["siteId", "guestId"]),

  commentRooms: defineTable({
    siteId: v.optional(v.id("sites")),
    roomId: v.string(),
    threadCount: v.number(),
    updatedAt: v.number(),
  })
    .index("by_room_id", ["roomId"])
    .index("by_site_room", ["siteId", "roomId"]),

  roles: defineTable({
    siteId: v.optional(v.id("sites")),
    name: v.string(),
    description: v.optional(v.string()),
    emailPatterns: v.optional(v.array(v.string())),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_name", ["name"])
    .index("by_site_name", ["siteId", "name"]),

  rolePermissions: defineTable({
    siteId: v.optional(v.id("sites")),
    roleId: v.id("roles"),
    pathPattern: v.optional(v.string()),
    includePathPatterns: v.optional(v.array(v.string())),
    excludePathPatterns: v.optional(v.array(v.string())),
    includeTags: v.optional(v.array(v.string())),
    excludeTags: v.optional(v.array(v.string())),
    createdAt: v.number(),
  })
    .index("by_role", ["roleId"])
    .index("by_site_role", ["siteId", "roleId"]),

  userRoles: defineTable({
    siteId: v.optional(v.id("sites")),
    userId: v.id("users"),
    roleId: v.id("roles"),
    createdAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_role", ["userId", "roleId"])
    .index("by_site_user", ["siteId", "userId"])
    .index("by_site_role", ["siteId", "roleId"]),

  pdfAccessRequests: defineTable({
    siteId: v.id("sites"),
    userId: v.id("users"),
    path: v.string(),
  })
    .index("by_site_user_path", ["siteId", "userId", "path"])
    .index("by_site", ["siteId"]),

  userSessions: defineTable({
    siteId: v.optional(v.id("sites")),
    userId: v.id("users"),
    tokenHash: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_user", ["userId"])
    .index("by_site_token", ["siteId", "tokenHash"])
    .index("by_expires", ["expiresAt"]),

  // Retired Epic SMART on FHIR lab ingestion. Its code is gone (see git
  // history); the tables stay declared so stored rows keep their shape.
  epicFhirOAuthStates: defineTable({
    siteId: v.optional(v.id("sites")),
    userId: v.optional(v.id("users")),
    providerKey: v.string(),
    stateHash: v.string(),
    redirectUri: v.string(),
    codeVerifierCiphertext: v.string(),
    fhirBaseUrl: v.string(),
    authorizationEndpoint: v.string(),
    tokenEndpoint: v.string(),
    scopes: v.array(v.string()),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_state_hash", ["stateHash"])
    .index("by_site_user", ["siteId", "userId"])
    .index("by_expires", ["expiresAt"]),

  epicFhirConnections: defineTable({
    siteId: v.optional(v.id("sites")),
    userId: v.optional(v.id("users")),
    providerKey: v.string(),
    providerName: v.string(),
    fhirBaseUrl: v.string(),
    authorizationEndpoint: v.string(),
    tokenEndpoint: v.string(),
    patientIdCiphertext: v.optional(v.string()),
    scopes: v.array(v.string()),
    accessTokenCiphertext: v.optional(v.string()),
    refreshTokenCiphertext: v.optional(v.string()),
    tokenExpiresAt: v.optional(v.number()),
    status: v.union(
      v.literal("active"),
      v.literal("error"),
      v.literal("revoked"),
    ),
    lastObservationIssuedAt: v.optional(v.string()),
    lastDiagnosticReportDate: v.optional(v.string()),
    lastSyncStartedAt: v.optional(v.number()),
    lastSyncAt: v.optional(v.number()),
    lastSyncError: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_site_provider", ["siteId", "providerKey"])
    .index("by_site_status", ["siteId", "status"])
    .index("by_site_user", ["siteId", "userId"]),

  epicFhirLabResults: defineTable({
    siteId: v.optional(v.id("sites")),
    connectionId: v.id("epicFhirConnections"),
    resourceType: v.string(),
    fhirId: v.string(),
    status: v.optional(v.string()),
    category: v.optional(v.string()),
    codeText: v.optional(v.string()),
    codeSystem: v.optional(v.string()),
    code: v.optional(v.string()),
    effectiveAt: v.optional(v.string()),
    issuedAt: v.optional(v.string()),
    sortAt: v.string(),
    valueText: v.optional(v.string()),
    unit: v.optional(v.string()),
    referenceRangeText: v.optional(v.string()),
    interpretation: v.optional(v.string()),
    rawHash: v.string(),
    rawJsonCiphertext: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_site_connection_sort", ["siteId", "connectionId", "sortAt"])
    .index("by_site_resource", ["siteId", "resourceType", "fhirId"])
    .index("by_connection_resource", ["connectionId", "resourceType", "fhirId"]),

  // --- Embedding queue (W3; convex/lib/embeddingQueue.ts) ---
  // One job per document whose stored embedding is not for its current
  // content. Small rows so depth/age counts never read document bodies.
  embeddingJobs: defineTable({
    documentId: v.id("documents"),
    siteId: v.id("sites"),
    contentHash: v.string(),
    state: v.union(v.literal("pending"), v.literal("running"), v.literal("dead")),
    attempts: v.number(),
    // When this content was first queued (lag); pending: not before; running: lease expiry.
    enqueuedAt: v.number(),
    runAt: v.number(),
    lastError: v.optional(v.union(v.literal("rateLimit"), v.literal("auth"), v.literal("timeout"), v.literal("other"))),
  })
    .index("by_document", ["documentId"])
    .index("by_state_runAt", ["state", "runAt"])
    .index("by_state_enqueued", ["state", "enqueuedAt"]),
  // Singleton ("worker"): when the worker chain runs next, and OpenAI's last
  // reported token budget, so consecutive runs pace themselves.
  embeddingQueueState: defineTable({
    key: v.literal("worker"),
    scheduledFor: v.optional(v.number()),
    rateLimitRemaining: v.optional(v.number()),
    rateLimitResetAt: v.optional(v.number()),
  }).index("by_key", ["key"]),
  // Batch outcomes, kept 7 days (convex/embeddingQueue.ts). Counts only.
  embeddingQueueEvents: defineTable({
    startedAt: v.number(), durationMs: v.number(), outcome: v.string(),
    claimed: v.number(), embedded: v.number(), stale: v.number(), deadLettered: v.number(), tokens: v.number(),
    failures: v.object({ rateLimit: v.number(), auth: v.number(), timeout: v.number(), other: v.number() }),
    queueDepth: v.number(), depthCapped: v.optional(v.boolean()), oldestPendingAgeMs: v.number(), deadLetterDepth: v.number(),
    nextRunInMs: v.optional(v.number()),
  }).index("by_started", ["startedAt"]),
  // --- end embedding queue ---
  // --- Publish readiness receipts (begin) ---
  // One row per site: the last scoped run's declared scope, written by its
  // finish, and the builder's digest of the snapshot that first covered it,
  // written in the install transaction. `receipt` lists each scope key's
  // contentHash as the installed public manifest lists it ("" when listed
  // without one, null when absent), aligned with `documents` and `assets`.
  manifestReceipts: defineTable({
    siteId: v.id("sites"), runId: v.string(), minimumRevision: v.number(),
    documents: v.array(v.string()), assets: v.array(v.string()),
    receipt: v.optional(v.object({ revision: v.number(), hash: v.string(),
      documents: v.array(v.union(v.string(), v.null())), assets: v.array(v.union(v.string(), v.null())) })),
  }).index("by_site", ["siteId"]),
  // --- Publish readiness receipts (end) ---
  // --- W2 (publish scale): page asset versions. ---
  // One row per page whose referenced images changed after the page was
  // published (see convex/lib/pageAssetVersions.ts). The manifest lists the
  // version for public pages, so the page's body URL moves and readers fetch
  // the body with the new image hashes. Small rows; absent for most pages.
  pageAssetVersions: defineTable({ siteId: v.id("sites"), slug: v.string(), version: v.string(), updatedAt: v.number() })
    .index("by_site_slug", ["siteId", "slug"]),
  // --- end W2 ---
  // --- W1 (format v3): content-addressed manifest chunks and roots. ---
  // A chunk is an immutable JSON array of one section's rows, keyed per site
  // by sha256(body). Hashes are scoped by site: a reader can never fetch
  // another site's chunk by guessing a hash. `unreferencedAt` marks a chunk
  // that left the current root (or was staged and never installed); the
  // sweeper deletes it 24 hours later unless the current root holds it again.
  manifestChunks: defineTable({
    siteId: v.id("sites"),
    section: v.union(v.literal("pages"), v.literal("assets"), v.literal("dirs"), v.literal("index")),
    hash: v.string(),
    body: v.string(),
    count: v.number(),
    bytes: v.number(),
    unreferencedAt: v.optional(v.number()),
  }).index("by_site_hash", ["siteId", "hash"])
    .index("by_site_unreferenced", ["siteId", "unreferencedAt"]),
  // One row per installed root; the last three per site are kept.
  // `sections` is the JSON of Record<Section, {depth, entries}> (a string
  // stays clear of Convex's array-length limit).
  manifestRoots: defineTable({
    siteId: v.id("sites"), revision: v.number(), rootVersion: v.number(), ruleId: v.number(), schemaVersion: v.number(),
    rootHash: v.string(), sections: v.string(), generatedAt: v.number(),
  }).index("by_site_revision", ["siteId", "revision"]),
  // --- end W1 ---
});
