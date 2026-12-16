/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as access from "../access.js";
import type * as adminStats from "../adminStats.js";
import type * as cleanup from "../cleanup.js";
import type * as commentRooms from "../commentRooms.js";
import type * as conversations from "../conversations.js";
import type * as crons from "../crons.js";
import type * as dicom from "../dicom.js";
import type * as documentMeta from "../documentMeta.js";
import type * as documents from "../documents.js";
import type * as embeddingQueue from "../embeddingQueue.js";
import type * as embeddingWorker from "../embeddingWorker.js";
import type * as guestNames from "../guestNames.js";
import type * as imageAnnotations from "../imageAnnotations.js";
import type * as journalDigest from "../journalDigest.js";
import type * as lib_accessPolicy from "../lib/accessPolicy.js";
import type * as lib_accessRevision from "../lib/accessRevision.js";
import type * as lib_assetVisibility from "../lib/assetVisibility.js";
import type * as lib_conversationAuth from "../lib/conversationAuth.js";
import type * as lib_documentMeta from "../lib/documentMeta.js";
import type * as lib_documentVersions from "../lib/documentVersions.js";
import type * as lib_embeddingQueue from "../lib/embeddingQueue.js";
import type * as lib_manifestDelta from "../lib/manifestDelta.js";
import type * as lib_manifestInstall from "../lib/manifestInstall.js";
import type * as lib_manifestRevision from "../lib/manifestRevision.js";
import type * as lib_manifestRoot from "../lib/manifestRoot.js";
import type * as lib_pageAssetVersions from "../lib/pageAssetVersions.js";
import type * as lib_pathologyModel from "../lib/pathologyModel.js";
import type * as lib_prefetchPriority from "../lib/prefetchPriority.js";
import type * as lib_publishRetirement from "../lib/publishRetirement.js";
import type * as lib_publishRun from "../lib/publishRun.js";
import type * as lib_serviceAuth from "../lib/serviceAuth.js";
import type * as lib_serviceFunctions from "../lib/serviceFunctions.js";
import type * as lib_site from "../lib/site.js";
import type * as manifestBuildEvents from "../manifestBuildEvents.js";
import type * as manifestBuilder from "../manifestBuilder.js";
import type * as manifestCache from "../manifestCache.js";
import type * as manifestChunks from "../manifestChunks.js";
import type * as manifestDeltaBuilder from "../manifestDeltaBuilder.js";
import type * as manifestRootBuilder from "../manifestRootBuilder.js";
import type * as manifestRootFullBuilder from "../manifestRootFullBuilder.js";
import type * as migrations from "../migrations.js";
import type * as pageShares from "../pageShares.js";
import type * as palettePicks from "../palettePicks.js";
import type * as pathology from "../pathology.js";
import type * as prefetch from "../prefetch.js";
import type * as sites from "../sites.js";
import type * as users from "../users.js";
import type * as wikiEdits from "../wikiEdits.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  access: typeof access;
  adminStats: typeof adminStats;
  cleanup: typeof cleanup;
  commentRooms: typeof commentRooms;
  conversations: typeof conversations;
  crons: typeof crons;
  dicom: typeof dicom;
  documentMeta: typeof documentMeta;
  documents: typeof documents;
  embeddingQueue: typeof embeddingQueue;
  embeddingWorker: typeof embeddingWorker;
  guestNames: typeof guestNames;
  imageAnnotations: typeof imageAnnotations;
  journalDigest: typeof journalDigest;
  "lib/accessPolicy": typeof lib_accessPolicy;
  "lib/accessRevision": typeof lib_accessRevision;
  "lib/assetVisibility": typeof lib_assetVisibility;
  "lib/conversationAuth": typeof lib_conversationAuth;
  "lib/documentMeta": typeof lib_documentMeta;
  "lib/documentVersions": typeof lib_documentVersions;
  "lib/embeddingQueue": typeof lib_embeddingQueue;
  "lib/manifestDelta": typeof lib_manifestDelta;
  "lib/manifestInstall": typeof lib_manifestInstall;
  "lib/manifestRevision": typeof lib_manifestRevision;
  "lib/manifestRoot": typeof lib_manifestRoot;
  "lib/pageAssetVersions": typeof lib_pageAssetVersions;
  "lib/pathologyModel": typeof lib_pathologyModel;
  "lib/prefetchPriority": typeof lib_prefetchPriority;
  "lib/publishRetirement": typeof lib_publishRetirement;
  "lib/publishRun": typeof lib_publishRun;
  "lib/serviceAuth": typeof lib_serviceAuth;
  "lib/serviceFunctions": typeof lib_serviceFunctions;
  "lib/site": typeof lib_site;
  manifestBuildEvents: typeof manifestBuildEvents;
  manifestBuilder: typeof manifestBuilder;
  manifestCache: typeof manifestCache;
  manifestChunks: typeof manifestChunks;
  manifestDeltaBuilder: typeof manifestDeltaBuilder;
  manifestRootBuilder: typeof manifestRootBuilder;
  manifestRootFullBuilder: typeof manifestRootFullBuilder;
  migrations: typeof migrations;
  pageShares: typeof pageShares;
  palettePicks: typeof palettePicks;
  pathology: typeof pathology;
  prefetch: typeof prefetch;
  sites: typeof sites;
  users: typeof users;
  wikiEdits: typeof wikiEdits;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
