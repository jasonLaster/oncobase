import { describe, expect, mock, test } from "bun:test";
import { getFunctionName, makeFunctionReference, type FunctionReference } from "convex/server";
import JSZip from "jszip";
import { manifestChunksFromManifest } from "@oncobase/wiki-content/server";
import {
  createWikiApiHandler,
  isPasswordGateEnabled,
  type ManifestChunksBackend,
} from "./wiki-api";
import { traceBackendHandler, type BackendProfile } from "./backend-tracing";
import { GATE_CACHE_TTL_MS, redactText } from "./reader-access";

process.env.WIKI_GATE_SESSION_SECRET = "wiki-api-test-gate-secret";
process.env.DIANA_WIKI_PASSWORD_HASH =
  "sha256:1b2fc9341a16ae4e30082965d537ae47c21a0f27fd43eab78330ed81751ae6db";

let fallbackBlobPath: string | null = null;
let fallbackBlobUrl: string | null = null;
let blobListCalls: Array<{ prefix: string; token: string }> = [];

// Route handlers load lazily, after this mock is installed; keep the rest of
// the real module (the publisher's blob helpers) available to them.
const realBlob = { ...await import("@vercel/blob") };
await mock.module("@vercel/blob", () => ({
  ...realBlob,
  list: async ({
    prefix,
    token,
  }: {
    limit: number;
    prefix: string;
    token: string;
  }) => {
    blobListCalls.push({ prefix, token });
    return {
      blobs:
        fallbackBlobPath === prefix && fallbackBlobUrl
          ? [{ pathname: prefix, url: fallbackBlobUrl }]
          : [],
    };
  },
}));

type FakeUser = {
  _id: string;
  email: string;
  name: string | null;
  passwordHash: string;
  passwordSalt: string;
};

type FakeSession = {
  tokenHash: string;
  userId: string;
  expiresAt: number;
};

type FakePage = {
  description?: string | null;
  contentHash?: string;
  slug: string;
  title: string;
  content: string;
  tags: string[];
  sensitive?: boolean;
};

type FakeAsset = {
  contentHash?: string;
  blobUrl: string;
  ownerSlugs?: string[];
  path: string;
  sensitive?: boolean;
  sizeBytes?: number;
};

// A cold public search answers from the index at once; tests that expect the
// exhaustive corpus on a cold handler ask to wait for it, as the reader's
// retry does.
function searchRequest(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("X-Wiki-Search-Wait", "exhaustive");
  return request(path, { ...init, headers });
}

function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Host", "127.0.0.1");
  return new Request(`http://127.0.0.1${path}`, {
    ...init,
    headers,
  });
}

function cookieFrom(response: Response) {
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  expect(cookie).toBeTruthy();
  return cookie!;
}

async function gateCookie(
  handler: ReturnType<typeof createWikiApiHandler>,
) {
  const login = await handler(
    request("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "diana" }),
    }),
  );
  expect(login?.status).toBe(200);
  return cookieFrom(login!);
}

async function signupCookie(
  handler: ReturnType<typeof createWikiApiHandler>,
  email: string,
) {
  const passwordGateCookie = await gateCookie(handler);
  const signup = await handler(
    request("/api/auth/signup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: passwordGateCookie,
      },
      body: JSON.stringify({
        email,
        password: "correct horse battery",
      }),
    }),
  );
  expect(signup?.status).toBe(200);
  return `${passwordGateCookie}; ${cookieFrom(signup!)}`;
}

function createFakeConvexClient({
  deniedSlugs = [],
  failPasswordGateLookup = false,
  passwordHash,
  passwordGate = false,
  passwordGateState,
  extraPages = [],
  extraAssets = [],
}: {
  deniedSlugs?: string[];
  failPasswordGateLookup?: boolean;
  passwordHash?: string;
  passwordGate?: boolean;
  extraPages?: FakePage[];
  extraAssets?: FakeAsset[];
  passwordGateState?: {
    lookups?: number;
    passwordGate: boolean;
    passwordHash?: string;
  };
} = {}) {
  const deniedSlugSet = new Set(deniedSlugs);
  const users = new Map<string, FakeUser>();
  const sessions = new Map<string, FakeSession>();
  const pages: FakePage[] = [
    ...extraPages,
    {
      slug: "wiki/public",
      title: "Public",
      tags: ["public"],
      content: "# Public\n\nPublic wiki body.",
    },
    {
      slug: "private/plan",
      title: "Private Plan",
      tags: ["private"],
      content: "# Private Plan\n\nSensitive note for Diana Laster and MRN 88855655.",
      sensitive: true,
    },
    {
      slug: "private/shared",
      title: "Shared owner",
      tags: ["private"],
      content: "# Shared owner",
      sensitive: true,
    },
  ];
  const assets: FakeAsset[] = [
    ...extraAssets,
    {
      path: "sources/public/image.avif",
      blobUrl: "data:image/avif;base64,YXZpZg==",
      ownerSlugs: [],
      sizeBytes: 4,
      sensitive: false,
    },
    {
      path: "sources/public/source.pdf",
      blobUrl: "https://blob.example/source.pdf",
      ownerSlugs: [],
      sizeBytes: 9,
      sensitive: false,
    },
    {
      path: "legacy/unversioned.png",
      blobUrl: "https://blob.example/legacy-unversioned.png",
      sizeBytes: 7,
    },
    {
      path: "private/images/scan.png",
      blobUrl: "https://blob.example/private-scan.png",
      ownerSlugs: ["private/plan"],
      sensitive: true,
      sizeBytes: 7,
    },
    {
      path: "private/plan.pdf",
      blobUrl: "https://blob.example/private-plan.pdf",
      ownerSlugs: ["private/plan", "private/shared"],
      sensitive: true,
      sizeBytes: 7,
    },
  ];

  return {
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      switch (getFunctionName(ref)) {
        case "sites:gate":
        case "sites:getBySlug": {
          if (failPasswordGateLookup) {
            throw new Error("site config unavailable");
          }
          if (passwordGateState) {
            passwordGateState.lookups =
              (passwordGateState.lookups ?? 0) + 1;
          }
          const config = passwordGateState ?? { passwordGate, passwordHash };
          return getFunctionName(ref) === "sites:gate"
            ? { passwordGate: config.passwordGate, passwordHash: config.passwordHash ?? null, piiPatterns: [] }
            : { slug: args.slug, ownerEmail: "history-admin@example.com", config };
        }
        case "users:getUsersByIds":
          return (args.ids as string[]).map((id, i) => ({ id, name: i ? null : "Jason Laster", email: "secret@example.com" }));
        case "users:getByEmailForAuth":
          return users.get(String(args.email)) ?? null;
        case "users:getSessionUser": {
          const session = sessions.get(String(args.tokenHash));
          if (!session || session.expiresAt <= Date.now()) return null;
          const user = [...users.values()].find((candidate) => candidate._id === session.userId);
          return user
            ? {
                _id: user._id,
                email: user.email,
                name: user.name,
                createdAt: Date.now(),
              }
            : null;
        }
        case "documents:listPageWithContent": {
          const includeSensitive = args.includeSensitive === true;
          const visiblePages = pages.filter((page) => (includeSensitive || !page.sensitive) && (!args.sensitiveOnly || page.sensitive === true));
          return {
            page: visiblePages.map((page) => ({
              ...page,
              description: page.description ?? null,
              contentHash: page.slug,
              sensitive: page.sensitive === true,
            })),
            isDone: true,
            continueCursor: null,
          };
        }
        case "documents:searchCorpusPlan":
          return { ranges: [{ partition: 0, from: null, to: null }], documents: pages.filter(page => !page.sensitive).length, planned: true };
        case "documents:listSearchPages":
          return {
            // Disjoint partitions: this fake keeps every public page in partition 0.
            page: pages.filter((page) => args.partition === 0 && !page.sensitive &&
              (args.from == null || page.slug >= String(args.from)) && (args.to == null || page.slug < String(args.to)))
              .map(({ slug, title, content }) => ({ slug, title, content, contentHash: slug })),
            isDone: true,
            continueCursor: "",
          };
        case "documents:search": {
          const query = String(args.query ?? "").toLowerCase();
          const limit = Number(args.limit ?? 10);
          return pages
            .filter(
              (page) =>
                !page.sensitive &&
                `${page.title}\n${page.content}`.toLowerCase().includes(query),
            )
            .slice(0, limit)
            .map((page) => ({
              slug: page.slug,
              title: page.title,
              tags: page.tags,
              excerpt: page.content,
            }));
        }
        case "documents:listPage":
        case "documents:listManifestPage": {
          const includeSensitive = args.includeSensitive === true;
          const visiblePages = pages.filter((page) => includeSensitive || !page.sensitive);
          return {
            page: visiblePages.map((page) => ({
              slug: page.slug,
              title: page.title,
              tags: page.tags,
              description: page.description ?? null,
              contentHash: page.slug,
              sensitive: page.sensitive === true,
              size: page.content.length,
            })),
            isDone: true,
            continueCursor: null,
          };
        }
        case "documents:listPdfAssetVisibilityPage": {
          const includeSensitive = args.includeSensitive === true;
          return {
            page: [
              {
                path: "sources/public/source.pdf",
                ownerSlugs: [],
                sensitive: false,
              },
              ...(includeSensitive
                ? [
                    {
                      path: "private/plan.pdf",
                      ownerSlugs: ["private/plan", "private/shared"],
                      sensitive: true,
                    },
                  ]
                : []),
            ],
            isDone: true,
            continueCursor: null,
          };
        }
        case "documents:listFileAssetVisibilityPage":
          return {
            // Every file asset of documents:listFileAssetsPage has a visibility row, as in Convex.
            page: [
              { path: "biopsy/raw/dicom.zip", ownerSlugs: [], sensitive: false },
              { path: "private/plan.zip", ownerSlugs: ["private/plan"], sensitive: true },
              ...extraAssets.map(({ path, ownerSlugs, sensitive }) => ({ path, ownerSlugs, sensitive })),
            ].filter(asset => args.includeSensitive || asset.sensitive === false),
            isDone: true,
            continueCursor: null,
          };
        case "documents:listPdfAssetsPage":
          return {
            page: [
              {
                path: "sources/public/source.pdf",
                blobUrl: "data:application/pdf;base64,JVBERi0xLjQKJUVPRgo=",
              },
            ],
            isDone: true,
            continueCursor: null,
          };
        case "documents:listPdfAssetPathsPage":
          return {
            page: ["sources/public/source.pdf"],
            isDone: true,
            continueCursor: null,
          };
        case "documents:listFileAssetsPage": {
          const includeSensitive = args.includeSensitive === true;
          return {
            page: [
              ...extraAssets,
              {
                path: "biopsy/raw/dicom.zip",
                blobUrl: "data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
              },
              ...(includeSensitive
                ? [
                    {
                      path: "private/plan.zip",
                      blobUrl: "data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
                    },
                  ]
                : []),
            ],
            isDone: true,
            continueCursor: null,
          };
        }
        case "documents:getBySlug": {
          const includeSensitive = args.includeSensitive === true;
          const page = pages.find((candidate) => candidate.slug === args.slug);
          if (!page || (page.sensitive && !includeSensitive)) return null;
          return {
            ...page,
            description: page.description ?? null,
            contentHash: page.slug,
            sensitive: page.sensitive === true,
          };
        }
        // Page history: every page has one past version, "<slug>-v1", whose
        // body repeats the live page's (so redaction applies to it too).
        case "documents:listVersions":
        case "documents:getVersion": {
          const page = pages.find((candidate) => candidate.slug === args.slug);
          if (!page || (page.sensitive && (!args.userId || deniedSlugSet.has(page.slug)))) return null;
          const version = { id: `${page.slug.replace(/\W/g, "")}v1`, title: page.title, versionAt: 1, source: "git", commitMessage: "Edit for Diana Laster", size: page.content.length };
          if (getFunctionName(ref) === "documents:listVersions") {
            return { slug: page.slug, sensitive: page.sensitive === true, current: { title: page.title, updatedAt: 2 }, versions: [version] };
          }
          return args.versionId === version.id ? { ...version, slug: page.slug, tags: page.tags, content: page.content, sensitive: page.sensitive === true } : null;
        }
        case "documents:getSensitivityBySlugs":
          return (args.slugs as string[]).flatMap((slug) => {
            const page = pages.find((candidate) => candidate.slug === slug);
            return page ? [{ slug, sensitive: page.sensitive === true }] : [];
          });
        case "access:canUserAccessSlug":
          return !deniedSlugSet.has(String(args.slug));
        case "access:listAllowedSensitiveManifestPage":
          return {
            page: pages.filter(page => page.sensitive === true && !deniedSlugSet.has(page.slug))
              .map(page => ({ slug: page.slug, title: page.title, tags: page.tags, description: null, contentHash: page.slug, sensitive: true, size: page.content.length })),
            isDone: true,
            continueCursor: null,
          };
        case "access:listAllowedSensitivePage":
          return { slugs: pages.filter(page => page.sensitive === true && !deniedSlugSet.has(page.slug)).map(page => page.slug), isDone: true, continueCursor: null };
        case "access:filterAccessibleSlugs":
          return (args.slugs as string[]).map((slug) => ({
            slug,
            allowed: !deniedSlugSet.has(slug),
            hasDocument: pages.some((candidate) => candidate.slug === slug),
          }));
        case "documents:listPdfAssets":
          return [
            {
              path: "sources/public/source.pdf",
              blobUrl: "data:application/pdf;base64,JVBERi0xLjQKJUVPRgo=",
            },
          ];
        case "documents:listFileAssets": {
          const includeSensitive = args.includeSensitive === true;
          return [
            {
              path: "biopsy/raw/dicom.zip",
              blobUrl: "data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
            },
            ...(includeSensitive
              ? [
                  {
                    path: "private/plan.zip",
                    blobUrl: "data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==",
                  },
                ]
              : []),
          ];
        }
        case "dicom:listSeries":
          expect(args.includeImages, "Catalog must not eagerly read every DICOM image").toBe(false);
          return [
            {
              _id: "series-1",
              seriesKey: "1.2.3",
              label: "2026-06-26 · MR · PHASE 2 SUB",
              relativeDirectory: "clean-v1/06-26-breast-mri/dicoms",
              modality: "MR",
              studyDescription: "BREAST MRI",
              seriesDescription: "PHASE 2 SUB",
              studyDate: "2026-06-26",
              seriesNumber: 101,
              imageCount: 1,
              images: [],
            },
          ];
        case "dicom:listSeriesImages":
          return [
            {
              _id: "image-1",
              fileName: "004013.dcm",
              path: "clean-v1/06-26-breast-mri/dicoms/004013.dcm",
              sizeBytes: 1024,
              contentHash: "dicomhash1",
              uploadedAt: 0,
              instanceNumber: 1,
              imagePosition: [0, 0, -89.28],
              rows: 512,
              columns: 512,
              pixelSpacing: [0.7031, 0.7031],
            },
          ];
        case "dicom:getImageByPath":
          return args.path === "clean-v1/06-26-breast-mri/dicoms/004013.dcm"
            ? {
                _id: "image-1",
                fileName: "004013.dcm",
                path: args.path,
                blobUrl: "data:application/dicom;base64,RElDTQ==",
                sizeBytes: 4,
                contentHash: "dicomhash1",
              }
            : null;
        case "documents:getBySlug":
          return pages.find((page) => page.slug === args.slug) ?? null;
        case "documents:getPdfAssetByPath":
        case "documents:getFileAssetByPath": {
          const asset = assets.find((candidate) => candidate.path === args.path);
          if (!asset) return null;
          const siblingSlug = asset.path.replace(/\.[^/.]+$/, "");
          const sibling = pages.find((page) => page.slug === siblingSlug);
          const sensitive = asset.sensitive ?? sibling?.sensitive === true;
          if (sensitive && args.includeSensitive !== true) return null;
          return asset;
        }
        default:
          throw new Error(`Unexpected query ${getFunctionName(ref)}`);
      }
    },
    async mutation(ref: FunctionReference<"mutation">, args: Record<string, unknown>) {
      switch (getFunctionName(ref)) {
        case "users:create": {
          const email = String(args.email);
          if (users.has(email)) throw new Error("An account with that email already exists");
          const user: FakeUser = {
            _id: `user_${users.size + 1}`,
            email,
            name: typeof args.name === "string" ? args.name : null,
            passwordHash: String(args.passwordHash),
            passwordSalt: String(args.passwordSalt),
          };
          users.set(email, user);
          return user._id;
        }
        case "users:createSession": {
          sessions.set(String(args.tokenHash), {
            tokenHash: String(args.tokenHash),
            userId: String(args.userId),
            expiresAt: Number(args.expiresAt),
          });
          return `session_${sessions.size}`;
        }
        case "users:deleteSession": {
          const deleted = sessions.delete(String(args.tokenHash));
          return { deleted };
        }
        default:
          throw new Error(`Unexpected mutation ${getFunctionName(ref)}`);
      }
    },
  };
}

describe("wiki Vite API auth and scoped archive behavior", () => {
  test("public illustrations shared with wiki updates work through both file routes", async () => {
    const slug = "wiki/education/designing-a-vaccine/index";
    const owner = "wiki/updates/week-13";
    const image = "wiki/education/designing-a-vaccine/images/steps-light.png";
    const handler = createWikiApiHandler(createFakeConvexClient({ passwordGate: true,
      extraPages: [{ slug, title: "Vaccine design", content: "Lesson", tags: [] },
        { slug: owner, title: "Updates", content: "Update", tags: [] }],
      extraAssets: [{ path: image, ownerSlugs: [slug, owner], sensitive: false,
        blobUrl: "data:image/png;base64,aW1hZ2U=" }],
    }) as never);
    for (const endpoint of ["/api/education/file", "/api/education/api/file", "/api/file"]) {
      const response = await handler(request(`${endpoint}?path=${encodeURIComponent(image)}`));
      expect(response?.status).toBe(200);
      expect(await response!.text()).toBe("image");
      expect(response!.headers.get("cache-control")).toBe("private, no-store");
    }
    const manifest = await (await handler(request("/api/education/manifest")))!.json();
    expect(manifest.pages.map((page: { slug: string }) => page.slug)).toEqual([slug]);
    const cookie = await gateCookie(handler);
    const wikiImage = await handler(request(`/api/file?path=${encodeURIComponent(image)}`, { headers: { Cookie: cookie } }));
    expect(wikiImage?.status).toBe(200);
    expect(await wikiImage!.text()).toBe("image");
  });
  test("dedicated education endpoints keep public scope with or without a wiki password", async () => {
    const slug = "wiki/education/oncology-101/index";
    const image = "wiki/education/oncology-101/cartoon.png";
    for (const passwordGate of [true, false]) {
      const handler = createWikiApiHandler(createFakeConvexClient({ passwordGate,
        extraPages: [{ slug, title: "Oncology 101", description: "Public lesson summary", content: "Public lesson <redact>Patient detail</redact>", tags: [] },
          { slug: "wiki/education/private-case", title: "Private case", content: "Private lesson", tags: [], sensitive: true }],
        extraAssets: [{ path: image, ownerSlugs: [slug], sensitive: false, blobUrl: "data:image/png;base64,aW1hZ2U=" },
          { path: "wiki/education/mixed.png", ownerSlugs: [slug, "private/plan"], sensitive: false, blobUrl: "data:image/png;base64,aW1hZ2U=" }],
      }) as never);
      const cookie = passwordGate ? await gateCookie(handler) : "wiki_user_session=test";
      for (const headers of [new Headers(), new Headers({ Cookie: cookie })]) {
        const manifestResponse = await handler(request("/api/education/manifest", { headers }));
        expect(manifestResponse?.status).toBe(200);
        expect(manifestResponse!.headers.get("cache-control")).toBe("private, no-store");
        const manifest = await manifestResponse!.json();
        expect(manifest.pages.map((page: { slug: string }) => page.slug)).toEqual([slug]);
        expect(JSON.stringify(manifest)).not.toContain("mixed.png");
        const batch = await (await handler(request(`/api/education/pages?slugs=${slug},private/plan,wiki/education/private-case`, { headers })))!.json();
        expect(batch.pages.map((page: { slug: string }) => page.slug)).toEqual([slug]);
        expect(batch.pages[0]?.description).toBe("Public lesson summary");
        expect(JSON.stringify(batch)).not.toContain("Patient detail");
        const search = await (await handler(request("/api/education/search?q=Public", { headers })))!.json();
        expect(search.results.map((page: { slug: string }) => page.slug)).toEqual([slug]);
        expect((await handler(request(`/api/education/api/file?path=${image}`, { headers })))?.status).toBe(200);
        expect((await handler(request("/api/education/file?path=wiki/education/mixed.png", { headers })))?.status).toBe(404);
        expect((await handler(request("/api/education/file?path=sources/public/file.pdf", { headers })))?.status).toBe(404);
        const copy = await handler(request(`/api/education/page-copy?slug=${slug}`, { headers }));
        expect(await copy!.text()).not.toContain("Patient detail");
        expect((await handler(request("/api/education/pages?scope=session", { headers })))?.status).toBe(401);
        expect((await handler(request("/api/education/search?q=Public&scope=session", { headers })))?.status).toBe(401);
      }
      expect((await handler(request("/api/education/manifest", { method: "POST" })))?.status).toBe(405);
      const chat = await handler(request("/api/education/chat"));
      expect(chat?.status).toBe(405);
      expect(chat?.headers.get("Allow")).toBe("POST, OPTIONS");
    }
  });
  test("anonymous Diana readers receive only redacted education pages, assets, and search results", async () => {
    const slug = "wiki/education/oncology-101/index";
    const image = "wiki/education/oncology-101/cartoon.png";
    const lab = "wiki/education/cellular-therapies/tools/lab.html";
    const handler = createWikiApiHandler(createFakeConvexClient({ passwordGate: true,
      extraPages: [
        { slug, title: "Oncology 101", tags: [], content: "# Oncology 101\n\nPublic lesson. <redact>Hidden patient detail</redact>" },
        { slug: "wiki/education/private-case", title: "Private case", tags: [], content: "Sensitive lesson", sensitive: true },
      ],
      extraAssets: [
        { path: image, ownerSlugs: [slug], sensitive: false, blobUrl: "data:image/png;base64,aW1hZ2U=" },
        { path: lab, ownerSlugs: [slug], sensitive: false, blobUrl: "data:text/html,<h1>Learning lab</h1>" },
        { path: "wiki/education/mixed.png", ownerSlugs: [slug, "private/plan"], sensitive: false, blobUrl: "data:image/png;base64,aW1hZ2U=" },
        { path: "wiki/education/unowned.png", ownerSlugs: [], sensitive: false, blobUrl: "data:image/png;base64,aW1hZ2U=" },
        { path: "wiki/education/private.png", ownerSlugs: [slug], sensitive: true, blobUrl: "data:image/png;base64,aW1hZ2U=" },
        { path: "wiki/education/mixed.html", ownerSlugs: [slug, "private/plan"], sensitive: false, blobUrl: "data:text/html,<h1>Mixed lab</h1>" },
        { path: "wiki/education/unowned.html", ownerSlugs: [], sensitive: false, blobUrl: "data:text/html,<h1>Unowned lab</h1>" },
        { path: "wiki/education/private.html", ownerSlugs: [slug], sensitive: true, blobUrl: "data:text/html,<h1>Private lab</h1>" },
      ],
    }) as never);
    for (const query of ["scope=public", "scope=session&fallback=public"]) {
      const response = await handler(request(`/api/wiki/session?${query}`));
      expect(response?.status).toBe(200);
      expect(response!.headers.get("cache-control")).toBe("private, no-store");
      expect(await response!.json()).toMatchObject({ scope: "public", authenticated: false,
        cacheKey: expect.stringMatching(/:education$/) });
    }
    const manifestResponse = await handler(request("/api/wiki/manifest"));
    const manifest = await manifestResponse!.json();
    expect(manifest.pages.map((page: { slug: string }) => page.slug)).toEqual([slug]);
    expect(JSON.stringify(manifest)).not.toContain("private/plan");
    expect(JSON.stringify(manifest)).not.toContain("sources/public");
    expect(JSON.stringify(manifest)).not.toContain("mixed.png");
    expect(JSON.stringify(manifest)).not.toContain("unowned.png");
    const batch = await (await handler(request("/api/wiki/pages")))!.json();
    expect(batch.pages.map((page: { slug: string }) => page.slug)).toEqual([slug]);
    expect(JSON.stringify(batch)).not.toContain("Hidden patient detail");
    const search = await (await handler(request("/api/search?q=Public")))!.json();
    expect(search.results.map((page: { slug: string }) => page.slug)).toEqual([slug]);
    const imageResponse = await handler(request(`/api/file?path=${image}`));
    expect(imageResponse?.status).toBe(200);
    expect(imageResponse!.headers.get("content-type")).toBe("image/png");
    expect(imageResponse!.headers.get("cache-control")).toBe("private, no-store");
    const labResponse = await handler(request(`/api/file?path=${lab}`));
    expect(labResponse?.status).toBe(200);
    expect(labResponse!.headers.get("content-type")).toContain("text/html");
    expect(labResponse!.headers.get("content-security-policy")).toBe("sandbox allow-scripts allow-popups");
    expect(await labResponse!.text()).toContain("Learning lab");
    for (const path of ["mixed.png", "unowned.png", "private.png", "mixed.html", "unowned.html", "private.html"]) {
      for (const route of ["/api/file", "/api/education/file"]) {
        expect((await handler(request(`${route}?path=wiki/education/${path}`)))?.status).toBe(404);
      }
    }
    const copy = await handler(request(`/api/page-copy?slug=${slug}`));
    expect(copy?.status).toBe(200);
    expect(await copy!.text()).not.toContain("Hidden patient detail");
    expect((await handler(request("/api/page-copy?slug=wiki/education/private-case")))?.status).toBe(404);
    const history = await handler(request(`/api/page-versions?slug=${slug}`));
    expect(history?.status).toBe(200);
    const { versions } = await history!.json();
    const version = await handler(request(`/api/page-versions?slug=${slug}&id=${versions[0].id}`));
    expect(version?.status).toBe(200);
    expect(await version!.text()).not.toContain("Hidden patient detail");
    expect((await handler(request("/api/page-versions?slug=wiki/education/private-case")))?.status).toBe(404);
    expect((await handler(request("/api/page-versions?slug=wiki/public")))?.status).toBe(401);
    expect((await handler(request("/api/wiki/pages?scope=session")))?.status).toBe(401);
    expect((await handler(request("/api/search?q=Public&scope=session")))?.status).toBe(401);
    expect((await handler(request("/api/wiki/prefetch")))?.status).toBe(200);
    expect((await handler(request("/api/wiki/prefetch", { method: "POST" })))?.status).toBe(401);
    // The existing password still restores the full non-sensitive reader.
    const cookie = await gateCookie(handler);
    const full = await (await handler(request("/api/wiki/manifest", { headers: { Cookie: cookie } })))!.json();
    expect(full.pages.map((page: { slug: string }) => page.slug)).toContain("wiki/public");
    const identity = await (await handler(request("/api/wiki/session?scope=public", { headers: { Cookie: cookie } })))!.json();
    expect(identity.cacheKey).not.toEndWith(":education");
  });

  test("serves published AVIF assets with their image MIME type", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const response = await handler(request("/api/file?path=sources/public/image.avif"));
    expect(response?.status).toBe(200);
    expect(response!.headers.get("content-type")).toBe("image/avif");
    expect(await response!.text()).toBe("avif");
  });

  test("gates non-educational content APIs with private responses", async () => {
    const handler = createWikiApiHandler(
      createFakeConvexClient({ passwordGate: true }) as never,
    );
    const readerPaths = [
      "/api/wiki/convex-token",
      "/api/wiki/pages?slugs=wiki/public",
      "/api/timeline",
      "/api/diagnostic-studies",
      "/api/dicom/file?path=example.dcm",
      "/api/dicom/studies",
      "/api/dicom/annotations",
      "/api/dicom/comparisons",
      "/api/test/diagnostic-studies",
      "/api/test/dicom-comparisons",
      "/api/ai-search",
      "/api/chat",
      "/api/tools",
      "/api/liveblocks-auth",
      "/api/liveblocks-threads",
      "/api/liveblocks-add-comment",
      "/api/liveblocks-delete-thread",
      "/api/liveblocks-users",
      "/api/liveblocks-guest",
      "/api/download",
      "/api/file?path=sources/public/source.pdf",
      "/api/page-copy?slug=wiki/public",
    ];

    for (const path of readerPaths) {
      const response = await handler(request(path));
      expect(response?.status, path).toBe(401);
      expect(response!.headers.get("cache-control"), path).toBe(
        "private, no-store",
      );
      expect(response!.headers.get("vary"), path).toContain("Cookie");
      expect(response!.headers.get("vary"), path).toContain("Host");
      expect(await response!.json(), path).toEqual({
        error: "Password gate authentication required",
      });
    }
  });

  test("public education does not remove the gate on other wiki sites", async () => {
    const base = createFakeConvexClient({ passwordGate: true });
    const client = { ...base, async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "sites:getByHost") return { slug: "other-wiki" };
      return base.query(ref, args);
    } };
    const handler = createWikiApiHandler(client as never);
    for (const path of ["/api/wiki/manifest", "/api/wiki/pages?slugs=wiki/education/index", "/api/search?q=lesson"]) {
      const response = await handler(new Request(`https://other-education-gate.example${path}`));
      expect(response?.status).toBe(401);
    }
    const education = await handler(new Request("https://other-education-gate.example/api/education/manifest"));
    expect(education?.status).toBe(404);
    expect(education!.headers.get("cache-control")).toBe("private, no-store");
  });

  test("allows a valid signed gate cookie across core content APIs", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL) =>
      new Response("%PDF-1.4", {
        headers: { "Content-Length": "8" },
      })) as typeof fetch;

    try {
      const handler = createWikiApiHandler(
        createFakeConvexClient({ passwordGate: true }) as never,
      );
      const gateCookieValue = await gateCookie(handler);
      const coreRequests = [
        request("/api/wiki/session", { headers: { Cookie: gateCookieValue } }),
        request("/api/wiki/prefetch", { headers: { Cookie: gateCookieValue } }),
        request("/api/wiki/manifest", { headers: { Cookie: gateCookieValue } }),
        request("/api/wiki/pages?slugs=wiki/public", {
          headers: { Cookie: gateCookieValue },
        }),
        request("/api/search?q=public", {
          headers: { Cookie: gateCookieValue },
        }),
        request("/api/download?type=markdown&scope=public", {
          headers: { Cookie: gateCookieValue },
        }),
        request("/api/file?path=sources/public/source.pdf", {
          headers: { Cookie: gateCookieValue },
        }),
        request("/api/page-copy?slug=wiki/public", {
          headers: { Cookie: gateCookieValue },
        }),
      ];

      for (const [index, gatedRequest] of coreRequests.entries()) {
        const response = await handler(gatedRequest);
        expect(response?.status, gatedRequest.url).toBe(200);
        if (index === 0) continue;
        expect(response!.headers.get("cache-control"), gatedRequest.url).toBe(
          "private, no-store",
        );
        expect(
          response!.headers.get("cdn-cache-control"),
          gatedRequest.url,
        ).toBeNull();
        expect(response!.headers.get("vary"), gatedRequest.url).toContain("Cookie");
        expect(response!.headers.get("vary"), gatedRequest.url).toContain("Host");
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("rejects an existing gate cookie after the configured password rotates", async () => {
    const originalHash = process.env.DIANA_WIKI_PASSWORD_HASH;
    const passwordGateState: {
      lookups?: number;
      passwordGate: boolean;
      passwordHash?: string;
    } = {
      passwordGate: true,
      passwordHash: originalHash,
    };
    const handler = createWikiApiHandler(
      createFakeConvexClient({
        passwordGate: true,
        passwordGateState,
      }) as never,
    );
    const cookie = await gateCookie(handler);

    expect(
      (
        await handler(
          request("/api/wiki/manifest", { headers: { Cookie: cookie } }),
        )
      )?.status,
    ).toBe(200);

    const lookupsBeforeRotation = passwordGateState.lookups ?? 0;
    passwordGateState.passwordHash = "sha256:rotated-password-hash";
    // Gate configuration is shared across requests for GATE_CACHE_TTL_MS; the
    // rotation takes effect, with exactly one new lookup, once it expires.
    const originalNow = Date.now;
    Date.now = () => originalNow() + GATE_CACHE_TTL_MS + 1;
    try {
      const afterRotation = await handler(
        request("/api/wiki/pages?slugs=wiki/public", { headers: { Cookie: cookie } }),
      );
      expect(afterRotation?.status).toBe(401);
      expect(passwordGateState.lookups).toBe(lookupsBeforeRotation + 1);
    } finally {
      Date.now = originalNow;
    }
  });

  test("fails closed without caching a custom site's gate lookup failure", async () => {
    let lookups = 0;
    const client = {
      async query() {
        lookups += 1;
        throw new Error("site config unavailable");
      },
    };

    await expect(
      isPasswordGateEnabled(client as never, "custom"),
    ).rejects.toThrow("site config unavailable");
    await expect(
      isPasswordGateEnabled(client as never, "custom"),
    ).rejects.toThrow("site config unavailable");
    expect(lookups).toBe(2);

    const handler = createWikiApiHandler(
      createFakeConvexClient({ failPasswordGateLookup: true }) as never,
    );
    const response = await handler(
      new Request("http://custom.localhost/api/wiki/manifest", {
        headers: { Host: "custom.localhost" },
      }),
    );
    expect(response?.status).toBe(503);
    expect(response!.headers.get("cache-control")).toBe("private, no-store");
    expect(response!.headers.get("vary")).toContain("Cookie");
  });

  test("keeps login, auth, share previews, and service endpoints outside the API gate", async () => {
    const handler = createWikiApiHandler(
      createFakeConvexClient({ passwordGate: true }) as never,
    );
    const requests = [
      request("/api/login"),
      request("/api/auth/session"),
      request("/api/wiki/session"),
      request("/api/share-preview?path=%2Fwiki%2Fpublic"),
      request("/api/liveblocks-webhook"),
      request("/api/publish/unknown"),
    ];

    for (const exemptRequest of requests) {
      const response = await handler(exemptRequest);
      expect(response, exemptRequest.url).not.toBeNull();
      expect(await response!.clone().text(), exemptRequest.url).not.toContain(
        "Password gate authentication required",
      );
    }
  });

  test("does not register the retired no-op post-deploy endpoint", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    expect(await handler(request("/api/post-deploy"))).toBeNull();
    expect(await handler(new Request("https://example.test/api/post-deploy", { method: "POST" }))).toBeNull();
  });

  test("serves a public page image anonymously through the gated API router", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient({ passwordGate: true }) as never);
    const response = await handler(request("/api/share-image?path=%2Fwiki%2Fpublic"));
    expect(response?.status).toBe(200);
    expect(response!.headers.get("content-type")).toBe("image/png");
    expect(response!.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await response!.arrayBuffer()).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });

  test("returns redacted line-level text search matches with source locations", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const response = await handler(searchRequest("/api/search?q=public"));

    expect(response?.status).toBe(200);
    expect(response!.headers.get("x-wiki-cache-scope")).toBe("public");
    expect(await response!.json()).toEqual({
      results: [
        {
          filePath: "wiki/public",
          slug: "wiki/public",
          title: "Public",
          matches: [
            {
              lineNumber: 1,
              lineContent: "# Public",
              matchStart: 2,
              matchEnd: 8,
            },
            {
              lineNumber: 3,
              lineContent: "Public wiki body.",
              matchStart: 0,
              matchEnd: 6,
            },
          ],
        },
      ],
    });
  });

  test("shares one public corpus load across concurrent text searches", async () => {
    const client = createFakeConvexClient();
    const originalQuery = client.query.bind(client);
    let corpusLoads = 0;
    client.query = async (ref, args) => {
      if (getFunctionName(ref) === "documents:listSearchPages") {
        corpusLoads += 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return originalQuery(ref, args);
    };
    const handler = createWikiApiHandler(client as never);

    const responses = await Promise.all([
      handler(request("/api/search?q=public")),
      handler(request("/api/search?q=body")),
    ]);

    expect(responses.map((response) => response?.status)).toEqual([200, 200]);
    expect(corpusLoads).toBe(1);
  });

  test("cold education search scans the curriculum slice, not the care-dominated index", async () => {
    const lesson = "wiki/education/immunology/lesson";
    const client = createFakeConvexClient({
      extraPages: [
        // More care-wiki matches than the interim index cap (30).
        ...Array.from({ length: 40 }, (_, index) => ({ slug: `wiki/care/page-${index}`, title: `Care ${index}`, content: "immunotherapy dose", tags: [] })),
        { slug: lesson, title: "Immunology", content: "# Immunology\n\nImmunotherapy basics.\nMore immunotherapy.", tags: [] },
      ],
    });
    const originalQuery = client.query.bind(client);
    let release = () => {};
    const corpusRead = new Promise<void>((resolve) => { release = resolve; });
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    client.query = async (ref, args) => {
      const name = getFunctionName(ref);
      calls.push({ name, args });
      // The whole-corpus load (open ranges) stays cold; the slice does not.
      if (name === "documents:listSearchPages" && args.from == null) await corpusRead;
      return originalQuery(ref, args);
    };
    const profiles: BackendProfile[] = [];
    const handler = traceBackendHandler(createWikiApiHandler(client as never), { onProfile: profile => profiles.push(profile) });
    try {
      // The index alone would return only care pages for this query.
      const indexed = await originalQuery(makeFunctionReference<"query">("documents:search"), { query: "immunotherapy", limit: 30 }) as Array<{ slug: string }>;
      expect(indexed.some(result => result.slug === lesson)).toBe(false);

      const response = await handler(request("/api/education/search?q=immunotherapy&limit=100"));
      expect(response!.headers.get("x-wiki-search-completeness")).toBe("education-slice");
      expect(response!.headers.get("cache-control")).toContain("no-store");
      expect(await response!.json()).toEqual({
        complete: false,
        retryAfterMs: 1_000,
        results: [{ filePath: lesson, slug: lesson, title: "Immunology", matches: [
          { lineNumber: 3, lineContent: "Immunotherapy basics.", matchStart: 0, matchEnd: 13 },
          { lineNumber: 4, lineContent: "More immunotherapy.", matchStart: 5, matchEnd: 18 },
        ] }],
      });
      expect(calls.some(call => call.name === "documents:search")).toBe(false);
      expect(calls.filter(call => call.name === "documents:listSearchPages" && call.args.from === "wiki/education/")
        .map(call => [call.args.partition, call.args.to])).toEqual([[0, "wiki/education0"], [1, "wiki/education0"], [2, "wiki/education0"], [3, "wiki/education0"]]);
      expect(profiles[0]!.attributes).toMatchObject({ "search.mode": "education-slice", "search.corpus.wait": "skipped-cold", "search.results": 1 });
      expect(profiles[0]!.phases.map(phase => phase.name)).toContain("search.education");
    } finally {
      release();
    }
  });

  test("a cold search answers from the index at once; later searches wait only for a load in flight", async () => {
    const client = createFakeConvexClient();
    const originalQuery = client.query.bind(client);
    let release = () => {};
    const corpusRead = new Promise<void>((resolve) => { release = resolve; });
    let corpusReads = 0;
    let indexedQueries = 0;
    client.query = async (ref, args) => {
      if (getFunctionName(ref) === "documents:listSearchPages") {
        corpusReads += 1;
        await corpusRead;
      }
      if (getFunctionName(ref) === "documents:search") indexedQueries += 1;
      return originalQuery(ref, args);
    };
    const profiles: BackendProfile[] = [];
    const handler = traceBackendHandler(
      createWikiApiHandler(client as never),
      { onProfile: profile => profiles.push(profile) },
    );
    const previousWait = process.env.WIKI_SEARCH_CORPUS_WAIT_MS;
    process.env.WIKI_SEARCH_CORPUS_WAIT_MS = "30";

    try {
      // This request starts the cold load: waiting cannot help, so the
      // indexed answer comes without spending the budget.
      const started = performance.now();
      const response = await handler(request("/api/search?q=public"));
      expect(performance.now() - started).toBeLessThan(30);
      expect(response?.status).toBe(200);
      expect(response!.headers.get("x-wiki-search-completeness")).toBe("indexed");
      // Interim results must not be replayed from a browser or CDN cache.
      expect(response!.headers.get("cache-control")).toBe("no-store");
      expect(await response!.json()).toEqual({
        complete: false,
        retryAfterMs: 1_000,
        results: [
          expect.objectContaining({
            excerpt: expect.stringContaining("Public wiki body"),
            slug: "wiki/public",
          }),
        ],
      });

      // An earlier request's load is in flight: wait up to the budget, with
      // the indexed query already running (budget is the ceiling).
      const timedOut = await handler(request("/api/search?q=wiki"));
      expect(timedOut!.headers.get("x-wiki-search-completeness")).toBe("indexed");

      // ...and when that load lands within the budget, answer exhaustively.
      const pending = handler(request("/api/search?q=body"));
      await new Promise((resolve) => setTimeout(resolve, 5));
      release();
      const inTime = await pending;
      expect(inTime!.headers.get("x-wiki-search-completeness")).toBe("exhaustive");
      expect(indexedQueries).toBe(3);

      // The reader's retry waits the long budget and gets the cacheable answer.
      const exhaustive = await handler(request("/api/search?q=public", { headers: { "X-Wiki-Search-Wait": "exhaustive" } }));
      expect(exhaustive!.headers.get("x-wiki-search-completeness")).toBe("exhaustive");
      expect(exhaustive!.headers.get("cache-control")).toContain("s-maxage=300");
      expect((await exhaustive!.json()).results.map((result: { slug: string }) => result.slug)).toEqual(["wiki/public"]);
      expect(corpusReads).toBe(1);
      // A settled corpus never starts an indexed query.
      expect(indexedQueries).toBe(3);

      // Fixed modes and counts only: prod traces show which path answered.
      expect(profiles.map(profile => profile.attributes)).toEqual([
        expect.objectContaining({ "search.mode": "indexed", "search.wait": "short", "search.corpus.wait": "skipped-cold", "search.corpus.state": "miss", "search.results": 1 }),
        expect.objectContaining({ "search.mode": "indexed", "search.wait": "short", "search.corpus.wait": "budget-exceeded", "search.corpus.wait_budget_ms": 30, "search.corpus.state": "fresh" }),
        expect.objectContaining({ "search.mode": "exhaustive", "search.wait": "short", "search.corpus.wait": "ready", "search.corpus.state": "fresh" }),
        expect.objectContaining({ "search.mode": "exhaustive", "search.wait": "exhaustive", "search.corpus.wait": "ready", "search.corpus.wait_budget_ms": 15_000, "search.corpus.state": "fresh",
          "search.corpus.pages": 1, "search.corpus.ranges": 1, "search.corpus.rpcs": 2, "search.corpus.planned": true, "search.results": 1 }),
      ]);
      expect(profiles[0]!.phases.map(phase => phase.name)).not.toContain("search.corpus");
      expect(profiles[0]!.phases.map(phase => phase.name)).toContain("search.indexed");
      expect(profiles[3]!.phases.map(phase => phase.name)).toContain("search.match");
    } finally {
      release();
      if (previousWait == null) delete process.env.WIKI_SEARCH_CORPUS_WAIT_MS;
      else process.env.WIKI_SEARCH_CORPUS_WAIT_MS = previousWait;
    }
  });

  test("public responses remove private metadata and personal contact details", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient({ extraPages: [{
      slug: "wiki/example", title: 'Test <redact label="L.">Laster</redact>', tags: [],
      description: "Jason Laster, Diana Pechter", content: "Public [email](mailto:diana.pechter%40gmail.com)",
    }] }) as never);
    for (const path of ["/api/wiki/manifest?scope=public", "/api/wiki/pages?scope=public"]) {
      const response = await handler(request(path));
      const text = await response!.text();
      expect(text).toContain("Test L.");
      if (path.includes("manifest")) expect(text).toContain("the caregiver, the patient");
      expect(text).not.toMatch(/laster|pechter|gmail|<redact/i);
    }
    expect(await (await handler(request("/api/search?q=914-806-0000")))!.json()).toEqual({ results: [] });
    const userIds = ["a".repeat(32), "b".repeat(32)];
    const users = await handler(request("/api/liveblocks-users", { method: "POST", body: JSON.stringify({ userIds }) }));
    expect(await users!.json()).toEqual({ users: { [userIds[0]]: { name: "Jason" }, [userIds[1]]: { name: "Guest" } } });
  });

  test("an ancestor index protects a stale public asset in file and archive reads", async () => {
    const path = "sources/mail/thread/attachments/note.txt";
    const handler = createWikiApiHandler(createFakeConvexClient({
      extraPages: [{ slug: "sources/mail/thread/index", title: "Private", content: "Private", tags: [], sensitive: true }],
      extraAssets: [{ path, ownerSlugs: [], sensitive: false, blobUrl: "data:text/plain,example", sizeBytes: 7 }],
    }) as never);
    expect((await handler(request("/api/file?path=" + path)))?.status).toBe(404);
    const archive = await handler(request("/api/download?type=full&scope=public"));
    const zip = await JSZip.loadAsync(await archive!.arrayBuffer());
    expect(Object.keys(zip.files)).not.toContain(path);
  });

  test("Diana non-education history requires admin access and redacts all text", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient({ deniedSlugs: ["private/shared"] }) as never);
    const reader = await signupCookie(handler, "history-reader@example.com");
    for (const url of ["/api/page-versions?slug=wiki/public", "/api/page-versions?slug=wiki/public&id=wikipublicv1"]) {
      expect((await handler(request(url)))?.status).toBe(404);
      expect((await handler(request(url, { headers: { Cookie: reader } })))?.status).toBe(404);
    }
    const cookie = await signupCookie(handler, "history-admin@example.com");
    const adminRequest = (url: string) => request(url, { headers: { Cookie: cookie } });
    const list = await handler(adminRequest("/api/page-versions?slug=wiki/public"));
    expect(list?.status).toBe(200);
    expect(list!.headers.get("x-wiki-cache-scope")).toBe("session");
    const history = await list!.json();
    expect(history.versions.map((version: { id: string }) => version.id)).toEqual(["wikipublicv1"]);
    expect(JSON.stringify(history)).not.toContain("Diana Laster");
    const version = await (await handler(adminRequest("/api/page-versions?slug=wiki/public&id=wikipublicv1")))!.json();
    expect(version.content).toContain("Public wiki body.");
    expect((await handler(adminRequest("/api/page-versions?slug=wiki/public&id=missing")))?.status).toBe(404);
    for (const path of ["/api/page-versions?slug=../x", "/api/page-versions?slug=wiki/public&id=a-b"]) {
      expect((await handler(request(path)))?.status).toBe(400);
    }

    // Restricted pages: 404 without a session, readable with one, never for a denied reader.
    expect((await handler(request("/api/page-versions?slug=private/plan")))?.status).toBe(404);
    const privateList = await handler(request("/api/page-versions?slug=private/plan", { headers: { Cookie: cookie } }));
    expect(privateList?.status).toBe(200);
    expect(privateList!.headers.get("x-wiki-cache-scope")).toBe("session");
    const privateVersion = await handler(request("/api/page-versions?slug=private/plan&id=privateplanv1", { headers: { Cookie: cookie } }));
    const privateBody = await privateVersion!.text();
    expect(privateBody).toContain("Sensitive note");
    expect(privateBody).not.toContain("88855655");
    expect((await handler(request("/api/page-versions?slug=private/shared", { headers: { Cookie: cookie } })))?.status).toBe(404);
  });

  test("keeps text and AI search in the explicit reader scope", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const cookie = await signupCookie(
      handler,
      "search-reader@example.com",
    );

    const publicText = await handler(
      searchRequest("/api/search?q=sensitive&scope=public", {
        headers: { Cookie: cookie },
      }),
    );
    expect(publicText?.status).toBe(200);
    expect(publicText!.headers.get("x-wiki-cache-scope")).toBe("public");
    expect(publicText!.headers.get("cache-control")).toContain("public");
    expect(publicText!.headers.get("vary")).not.toContain("Cookie");
    expect(await publicText!.json()).toEqual({ results: [] });

    const defaultText = await handler(
      searchRequest("/api/search?q=sensitive", {
        headers: { Cookie: cookie },
      }),
    );
    expect(defaultText?.status).toBe(200);
    expect(defaultText!.headers.get("x-wiki-cache-scope")).toBe("public");
    expect(await defaultText!.json()).toEqual({ results: [] });

    const sessionText = await handler(
      request("/api/search?q=sensitive&scope=session", {
        headers: { Cookie: cookie },
      }),
    );
    expect(sessionText?.status).toBe(200);
    expect(sessionText!.headers.get("x-wiki-cache-scope")).toBe("session");
    expect(sessionText!.headers.get("cache-control")).toContain("private");
    expect(sessionText!.headers.get("vary")).toContain("Cookie");
    expect(await sessionText!.json()).toEqual({
      results: [
        expect.objectContaining({
          slug: "private/plan",
          matches: [
            expect.objectContaining({
              lineContent: expect.stringContaining("Sensitive note"),
            }),
          ],
        }),
      ],
    });

    const unauthorizedText = await handler(
      request("/api/search?q=sensitive&scope=session"),
    );
    expect(unauthorizedText?.status).toBe(401);
    expect(unauthorizedText!.headers.get("cache-control")).toBe("private, no-store");
    expect(unauthorizedText!.headers.get("x-wiki-cache-scope")).toBe("session");

    const publicAi = await handler(
      request("/api/ai-search?scope=public", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: JSON.stringify({ query: "" }),
      }),
    );
    expect(publicAi?.status).toBe(200);
    expect(publicAi!.headers.get("x-wiki-cache-scope")).toBe("public");
    expect(publicAi!.headers.get("cache-control")).toBe("private, no-store");
    expect(publicAi!.headers.get("vary")).not.toContain("Cookie");
    expect(await publicAi!.json()).toEqual({ results: [] });

    const sessionAi = await handler(
      request("/api/ai-search?scope=session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: JSON.stringify({ query: "" }),
      }),
    );
    expect(sessionAi?.status).toBe(200);
    expect(sessionAi!.headers.get("x-wiki-cache-scope")).toBe("session");
    expect(sessionAi!.headers.get("cache-control")).toBe("private, no-store");
    expect(sessionAi!.headers.get("vary")).toContain("Cookie");
    expect(await sessionAi!.json()).toEqual({ results: [] });

    const unauthorizedAi = await handler(
      request("/api/ai-search?scope=session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "" }),
      }),
    );
    expect(unauthorizedAi?.status).toBe(401);
    expect(unauthorizedAi!.headers.get("cache-control")).toBe("private, no-store");
    expect(unauthorizedAi!.headers.get("x-wiki-cache-scope")).toBe("session");
  });

  test("keeps password-login redirects and responses out of shared caches", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);

    const missingToken = await handler(request("/api/login?redirect=%2Fwiki%2Fpublic"));
    expect(missingToken?.status).toBe(302);
    expect(missingToken!.headers.get("cache-control")).toBe("private, no-store");
    expect(missingToken!.headers.get("vary")).toContain("Cookie");
    expect(missingToken!.headers.get("location")).toBe(
      "http://127.0.0.1/sign-in?redirect=%2Fwiki%2Fpublic",
    );
    expect(missingToken!.headers.get("set-cookie")).toBeNull();

    const tokenLogin = await handler(
      request("/api/login?token=diana&redirect=%2Fwiki%2Fpublic"),
    );
    expect(tokenLogin?.status).toBe(302);
    expect(tokenLogin!.headers.get("cache-control")).toBe("private, no-store");
    expect(tokenLogin!.headers.get("set-cookie")).toBeNull();
    expect(tokenLogin!.headers.get("vary")).toContain("Cookie");
    expect(tokenLogin!.headers.get("location")).toBe(
      "http://127.0.0.1/sign-in?redirect=%2Fwiki%2Fpublic",
    );
    expect(tokenLogin!.headers.get("location")).not.toContain("token");

    for (const redirect of ["https://evil.example/phish", "//evil.example/phish"]) {
      const unsafeTokenLogin = await handler(
        request(
          `/api/login?token=diana&redirect=${encodeURIComponent(redirect)}`,
        ),
      );
      expect(unsafeTokenLogin?.status).toBe(302);
      expect(unsafeTokenLogin!.headers.get("location")).toBe(
        "http://127.0.0.1/sign-in?redirect=%2F",
      );
      expect(unsafeTokenLogin!.headers.get("set-cookie")).toBeNull();
    }

    const passwordLogin = await handler(
      request("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "diana" }),
      }),
    );
    expect(passwordLogin?.status).toBe(200);
    expect(passwordLogin!.headers.get("cache-control")).toBe("private, no-store");
    expect(passwordLogin!.headers.get("vary")).toContain("Cookie");
  });

  test("rejects malformed password-login bodies with 400 instead of failing", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const login = (body: string) => handler(request("/api/login", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
    }));
    for (const body of ["{not json", "", "null", "[]", '"diana"']) {
      const response = await login(body);
      expect(response?.status).toBe(400);
      expect(response!.headers.get("cache-control")).toBe("private, no-store");
      expect(response!.headers.get("set-cookie")).toBeNull();
    }
    const wrongType = await login(JSON.stringify({ password: ["diana"] }));
    expect(wrongType?.status).toBe(401);
    expect(wrongType!.headers.get("set-cookie")).toBeNull();
  });

  test("signs up, reads the session, rejects bad sign-in, and signs out without live Convex writes", async () => {
    const handler = createWikiApiHandler(
      createFakeConvexClient({ passwordGate: true }) as never,
    );
    const email = "reader@example.com";
    const password = "correct horse battery";

    const deniedSignup = await handler(
      request("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name: "Reader", password }),
      }),
    );
    expect(deniedSignup?.status).toBe(403);
    expect(deniedSignup!.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    expect(deniedSignup!.headers.get("vary")).toContain("Cookie");

    const passwordGateCookie = await gateCookie(handler);
    const signup = await handler(
      request("/api/auth/signup", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: passwordGateCookie,
        },
        body: JSON.stringify({ email, name: "Reader", password }),
      }),
    );
    expect(signup?.status).toBe(200);
    const cookie = `${passwordGateCookie}; ${cookieFrom(signup!)}`;
    expect(await signup!.json()).toEqual({
      ok: true,
      user: { email, name: "Reader" },
    });

    const session = await handler(request("/api/auth/session", { headers: { Cookie: cookie } }));
    expect(session?.status).toBe(200);
    expect(await session!.json()).toEqual({ user: {
      _id: expect.any(String), createdAt: expect.any(Number),
      email, isAdmin: false, name: "Reader",
    }, authProviders: { google: false, password: true } });

    const badSignin = await handler(
      request("/api/auth/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "wrong-password" }),
      }),
    );
    expect(badSignin?.status).toBe(401);

    const signout = await handler(
      request("/api/auth/signout", {
        method: "POST",
        headers: { Cookie: cookie },
      }),
    );
    expect(signout?.status).toBe(200);
    expect(signout!.headers.get("set-cookie")).toContain("Max-Age=0");

    const afterSignout = await handler(request("/api/auth/session", { headers: { Cookie: cookie } }));
    expect(await afterSignout!.json()).toEqual({ user: null, authProviders: { google: false, password: true } });
  });

  test("keeps public and session zip archives scoped and redacted", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const cookie = await signupCookie(
      handler,
      "archive-reader@example.com",
    );

    const publicArchive = await handler(request("/api/download?type=markdown&scope=public"));
    expect(publicArchive?.status).toBe(200);
    expect(publicArchive!.headers.get("x-wiki-cache-scope")).toBe("public");
    const publicZip = await JSZip.loadAsync(await publicArchive!.arrayBuffer());
    expect(Object.keys(publicZip.files)).toContain("wiki/public.md");
    expect(Object.keys(publicZip.files)).not.toContain("private/plan.md");

    const sessionArchive = await handler(
      request("/api/download?type=markdown&scope=session", {
        headers: { Cookie: cookie },
      }),
    );
    expect(sessionArchive?.status).toBe(200);
    expect(sessionArchive!.headers.get("x-wiki-cache-scope")).toBe("session");
    expect(sessionArchive!.headers.get("cache-control")).toContain("private");
    const sessionZip = await JSZip.loadAsync(await sessionArchive!.arrayBuffer());
    expect(Object.keys(sessionZip.files)).toContain("private/plan.md");
    const privateBody = await sessionZip.file("private/plan.md")!.async("string");
    expect(privateBody).not.toContain("Diana Laster");
    expect(privateBody).not.toContain("88855655");

    const fullArchive = await handler(request("/api/download?type=full&scope=public&limit=1"));
    const fullZip = await JSZip.loadAsync(await fullArchive!.arrayBuffer());
    expect(Object.keys(fullZip.files)).toContain("sources/public/source.pdf");
    expect(Object.keys(fullZip.files)).toContain("biopsy/raw/dicom.zip");
    expect(Object.keys(fullZip.files)).not.toContain("private/plan.zip");

    const sessionFullArchive = await handler(
      request("/api/download?type=full&scope=session&limit=1", {
        headers: { Cookie: cookie },
      }),
    );
    const sessionFullZip = await JSZip.loadAsync(await sessionFullArchive!.arrayBuffer());
    expect(Object.keys(sessionFullZip.files)).toContain("private/plan.zip");
  });

  test("an asset listing failure returns 503 instead of a truncated 200 archive", async () => {
    const fake = createFakeConvexClient();
    const failing = {
      ...fake,
      query: (ref: FunctionReference<"query">, args: Record<string, unknown>) => {
        if (getFunctionName(ref) === "documents:listPdfAssetsPage") return Promise.reject(new Error("Too many bytes read"));
        return fake.query(ref, args);
      },
    };
    const handler = createWikiApiHandler(failing as never);
    const archive = await handler(request("/api/download?type=full&scope=public"));
    expect(archive?.status).toBe(503);
    expect(archive!.headers.get("cache-control")).toBe("no-store");
    // Markdown-only archives don't list assets and still stream.
    expect((await handler(request("/api/download?type=markdown&scope=public")))?.status).toBe(200);
  });

  test("download access checks are batched instead of one RPC per page or asset", async () => {
    const fake = createFakeConvexClient({ deniedSlugs: ["private/plan"] });
    const calls: string[] = [];
    const counting = {
      ...fake,
      query: (ref: FunctionReference<"query">, args: Record<string, unknown>) => {
        calls.push(getFunctionName(ref));
        return fake.query(ref, args);
      },
    };
    const handler = createWikiApiHandler(counting as never);
    const cookie = await signupCookie(handler, "batched-archive@example.com");
    calls.length = 0;

    const archive = await handler(request("/api/download?type=full&scope=session", { headers: { Cookie: cookie } }));
    const zip = await JSZip.loadAsync(await archive!.arrayBuffer());
    expect(Object.keys(zip.files)).not.toContain("private/plan.zip");
    expect(Object.keys(zip.files)).not.toContain("private/plan.md");
    expect(Object.keys(zip.files)).toContain("biopsy/raw/dicom.zip");
    expect(calls).not.toContain("documents:getBySlug");
    expect(calls).not.toContain("access:canUserAccessSlug");
    expect(calls.filter(name => name === "documents:getSensitivityBySlugs")).toHaveLength(1);
    // One for the sensitive asset siblings, one for the sensitive markdown page.
    expect(calls.filter(name => name === "access:filterAccessibleSlugs")).toHaveLength(2);
  });

  test("serves a nested sensitive asset when the signed-in user can access every owner", async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls: RequestInfo[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(input as RequestInfo);
      return new Response("private", {
        headers: { "Content-Length": "7" },
      });
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(createFakeConvexClient() as never);
      const cookie = await signupCookie(
        handler,
        "nested-owner@example.com",
      );
      const response = await handler(
        request("/api/file?path=private%2Fimages%2Fscan.png", {
          headers: { Cookie: cookie },
        }),
      );

      expect(response?.status).toBe(200);
      expect(response!.headers.get("cache-control")).toContain("private");
      expect(response!.headers.get("x-wiki-cache-scope")).toBe("session");
      expect(response!.headers.get("vary")).toContain("Cookie");
      expect(fetchCalls).toEqual(["https://blob.example/private-scan.png"]);
      expect(await response!.text()).toBe("private");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("rejects a sensitive asset when the signed-in user lacks any recorded owner", async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls: RequestInfo[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(input as RequestInfo);
      return new Response("private");
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(
        createFakeConvexClient({
          deniedSlugs: ["private/shared"],
        }) as never,
      );
      const cookie = await signupCookie(
        handler,
        "partial-owner@example.com",
      );
      const response = await handler(
        request("/api/file?path=private%2Fplan.pdf", {
          headers: { Cookie: cookie },
        }),
      );

      expect(response?.status).toBe(404);
      expect(response!.headers.get("cache-control")).toBe(
        "private, no-store",
      );
      expect(response!.headers.get("vary")).toContain("Cookie");
      expect(fetchCalls).toEqual([]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("denies gate-only sensitive assets while keeping gated public files private", async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls: RequestInfo[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(input as RequestInfo);
      return new Response("public", {
        headers: { "Content-Length": "6" },
      });
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(createFakeConvexClient() as never);
      const gateCookieValue = await gateCookie(handler);

      const sensitive = await handler(
        request("/api/file?path=private%2Fimages%2Fscan.png", {
          headers: { Cookie: gateCookieValue },
        }),
      );
      expect(sensitive?.status).toBe(404);
      expect(sensitive!.headers.get("cache-control")).toBe(
        "private, no-store",
      );
      expect(sensitive!.headers.get("vary")).toContain("Cookie");
      expect(fetchCalls).toEqual([]);

      const publicFile = await handler(
        request("/api/file?path=sources%2Fpublic%2Fsource.pdf", {
          headers: { Cookie: gateCookieValue },
        }),
      );
      expect(publicFile?.status).toBe(200);
      expect(publicFile!.headers.get("cache-control")).toContain("private");
      expect(publicFile!.headers.get("x-wiki-cache-scope")).toBe("public");
      expect(fetchCalls).toEqual(["https://blob.example/source.pdf"]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("does not fetch a tombstoned or unknown asset", async () => {
    const originalFetch = globalThis.fetch;
    const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
    const fetchCalls: RequestInfo[] = [];
    process.env.BLOB_READ_WRITE_TOKEN = "test-blob-token";
    fallbackBlobPath = "sites/diana/files/deleted/scan.png";
    fallbackBlobUrl = "https://blob.example/recovered-scan.png";
    blobListCalls = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(input as RequestInfo);
      return new Response("unexpected");
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(createFakeConvexClient() as never);
      const cookie = await signupCookie(
        handler,
        "missing-asset@example.com",
      );
      const response = await handler(
        request("/api/file?path=deleted%2Fscan.png", {
          headers: { Cookie: cookie },
        }),
      );

      expect(response?.status).toBe(404);
      expect(response!.headers.get("cache-control")).toBe(
        "private, no-store",
      );
      expect(fetchCalls).toEqual([]);
      expect(blobListCalls).toEqual([]);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBlobToken === undefined) {
        delete process.env.BLOB_READ_WRITE_TOKEN;
      } else {
        process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;
      }
      fallbackBlobPath = null;
      fallbackBlobUrl = null;
      blobListCalls = [];
    }
  });

  test("does not fetch an asset with incomplete legacy visibility metadata", async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls: RequestInfo[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(input as RequestInfo);
      return new Response("unexpected");
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(createFakeConvexClient() as never);
      const cookie = await signupCookie(
        handler,
        "legacy-asset@example.com",
      );
      const response = await handler(
        request("/api/file?path=legacy%2Funversioned.png", {
          headers: { Cookie: cookie },
        }),
      );

      expect(response?.status).toBe(404);
      expect(response!.headers.get("cache-control")).toBe(
        "private, no-store",
      );
      expect(fetchCalls).toEqual([]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  for (const fallbackPath of [
    "sites/diana/files/sources/public/source.pdf",
    "files/sources/public/source.pdf",
  ]) {
    test(`recovers a stale active Blob URL from ${fallbackPath}`, async () => {
      const originalFetch = globalThis.fetch;
      const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
      const fetchCalls: Array<{
        input: RequestInfo | URL;
        range: string | null;
      }> = [];
      process.env.BLOB_READ_WRITE_TOKEN = "test-blob-token";
      fallbackBlobPath = fallbackPath;
      fallbackBlobUrl = "https://blob.example/recovered-source.pdf";
      blobListCalls = [];
      globalThis.fetch = (async (
        input: RequestInfo | URL,
        init?: RequestInit,
      ) => {
        fetchCalls.push({
          input,
          range: new Headers(init?.headers).get("Range"),
        });
        if (input === "https://blob.example/source.pdf") {
          return new Response("stale", { status: 404 });
        }
        return new Response("abc", {
          status: 206,
          headers: {
            "Accept-Ranges": "bytes",
            "Content-Length": "3",
            "Content-Range": "bytes 0-2/9",
          },
        });
      }) as typeof fetch;

      try {
        const handler = createWikiApiHandler(createFakeConvexClient() as never);
        const gateCookieValue = await gateCookie(handler);
        const response = await handler(
          request("/api/file?path=sources/public/source.pdf", {
            headers: {
              Cookie: gateCookieValue,
              Range: "bytes=0-2",
            },
          }),
        );

        expect(response?.status).toBe(206);
        expect(response!.headers.get("accept-ranges")).toBe("bytes");
        expect(response!.headers.get("content-range")).toBe("bytes 0-2/9");
        expect(response!.headers.get("content-length")).toBe("3");
        expect(response!.headers.get("cache-control")).toContain("private");
        expect(response!.headers.get("vary")).toContain("Cookie");
        expect(response!.headers.get("x-wiki-cache-scope")).toBe("public");
        expect(await response!.text()).toBe("abc");
        expect(fetchCalls).toEqual([
          {
            input: "https://blob.example/source.pdf",
            range: "bytes=0-2",
          },
          {
            input: "https://blob.example/recovered-source.pdf",
            range: "bytes=0-2",
          },
        ]);
        expect(blobListCalls).toEqual(
          fallbackPath.startsWith("sites/")
            ? [
                {
                  prefix: "sites/diana/files/sources/public/source.pdf",
                  token: "test-blob-token",
                },
              ]
            : [
                {
                  prefix: "sites/diana/files/sources/public/source.pdf",
                  token: "test-blob-token",
                },
                {
                  prefix: "files/sources/public/source.pdf",
                  token: "test-blob-token",
                },
              ],
        );
      } finally {
        globalThis.fetch = originalFetch;
        if (originalBlobToken === undefined) {
          delete process.env.BLOB_READ_WRITE_TOKEN;
        } else {
          process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;
        }
        fallbackBlobPath = null;
        fallbackBlobUrl = null;
        blobListCalls = [];
      }
    });
  }

  test("preserves a recovered Blob 416 response and range metadata", async () => {
    const originalFetch = globalThis.fetch;
    const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
    process.env.BLOB_READ_WRITE_TOKEN = "test-blob-token";
    fallbackBlobPath = "sites/diana/files/sources/public/source.pdf";
    fallbackBlobUrl = "https://blob.example/recovered-source.pdf";
    blobListCalls = [];
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(new Headers(init?.headers).get("Range")).toBe("bytes=99-100");
      if (input === "https://blob.example/source.pdf") {
        return new Response("stale", { status: 404 });
      }
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */9" },
      });
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(createFakeConvexClient() as never);
      const response = await handler(
        request("/api/file?path=sources/public/source.pdf", {
          headers: { Range: "bytes=99-100" },
        }),
      );

      expect(response?.status).toBe(416);
      expect(response!.headers.get("content-range")).toBe("bytes */9");
      expect(response!.headers.get("x-wiki-cache-scope")).toBe("public");
    } finally {
      globalThis.fetch = originalFetch;
      if (originalBlobToken === undefined) {
        delete process.env.BLOB_READ_WRITE_TOKEN;
      } else {
        process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;
      }
      fallbackBlobPath = null;
      fallbackBlobUrl = null;
      blobListCalls = [];
    }
  });

  test("passes Range through /api/file and streams 206 responses", async () => {
    const originalFetch = globalThis.fetch;
    const fetchCalls: RequestInfo[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls.push(input as RequestInfo);
      expect(new Headers(init?.headers).get("Range")).toBe("bytes=0-3");
      return new Response("abcd", {
        status: 206,
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Length": "4",
          "Content-Range": "bytes 0-3/9",
        },
      });
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(createFakeConvexClient() as never);
      const response = await handler(
        request("/api/file?path=sources/public/source.pdf", {
          headers: { Range: "bytes=0-3" },
        }),
      );

      expect(fetchCalls).toHaveLength(1);
      expect(response?.status).toBe(206);
      expect(response!.headers.get("accept-ranges")).toBe("bytes");
      expect(response!.headers.get("content-range")).toBe("bytes 0-3/9");
      expect(response!.headers.get("content-length")).toBe("4");
      expect(await response!.text()).toBe("abcd");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("preserves an upstream 416 response and range metadata", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Range")).toBe("bytes=99-100");
      return new Response(null, {
        status: 416,
        headers: {
          "Content-Range": "bytes */9",
        },
      });
    }) as typeof fetch;

    try {
      const handler = createWikiApiHandler(createFakeConvexClient() as never);
      const response = await handler(
        request("/api/file?path=sources/public/source.pdf", {
          headers: { Range: "bytes=99-100" },
        }),
      );

      expect(response?.status).toBe(416);
      expect(response!.headers.get("content-range")).toBe("bytes */9");
      expect(response!.headers.get("x-wiki-cache-scope")).toBe("public");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("serves selected DICOM images with the shared geometry fields", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const response = await handler(request("/api/dicom/series?key=1.2.3"));

    expect(response?.status).toBe(200);
    const catalog = (await response!.json()) as { images: Array<Record<string, unknown>> };
    expect(Object.keys(catalog.images[0]!).sort()).toEqual([
      "byteLength",
      "columns",
      "fileName",
      "id",
      "imageId",
      "imagePosition",
      "instanceNumber",
      "modifiedAt",
      "pixelSpacing",
      "relativePath",
      "rows",
      "sortIndex",
    ]);
    expect(catalog.images[0]!.pixelSpacing).toEqual([0.7031, 0.7031]);
  });

  for (const query of ["", "?directory=clean-v1%2F06-26-breast-mri%2Fdicoms"]) test(`serves DICOM summaries (${query || "unfiltered"}) and lazily loads a selected series`, async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const catalogResponse = await handler(
      request(`/api/dicom/studies${query}`),
    );

    expect(catalogResponse?.status).toBe(200);
    const catalog = (await catalogResponse!.json()) as {
      series: Array<{ images: unknown[]; seriesKey: string }>;
    };
    expect(catalog.series).toHaveLength(1);
    expect(catalog.series[0]).toMatchObject({
      seriesKey: "1.2.3",
      images: [],
    });

    const seriesResponse = await handler(
      request("/api/dicom/series?key=1.2.3"),
    );
    expect(seriesResponse?.status).toBe(200);
    const series = (await seriesResponse!.json()) as {
      images: Array<Record<string, unknown>>;
    };
    expect(series.images).toHaveLength(1);
    expect(series.images[0]).toMatchObject({
      imageId:
        "/api/dicom/file?path=clean-v1%2F06-26-breast-mri%2Fdicoms%2F004013.dcm&v=dicomhash1",
      pixelSpacing: [0.7031, 0.7031],
    });
  });

  test("rejects legacy DICOM paths and ZIPs before storage lookup", async () => {
    const fake = createFakeConvexClient();
    const handler = createWikiApiHandler({
      ...fake,
      async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
        if (getFunctionName(ref) === "dicom:getImageByPath") {
          return { blobUrl: "data:application/dicom;base64,RElDTQ==", sizeBytes: 4, fileName: "legacy.dcm" };
        }
        return fake.query(ref, args);
      },
    } as never);
    for (const path of ["4-10 biopsy/legacy.dcm", "06-26-breast-mri/dicoms/004013.dcm",
      "clean-v1/06-26-breast-mri/dicoms/../../legacy.dcm"]) {
      expect((await handler(request(`/api/dicom/file?path=${encodeURIComponent(path)}&v=old`)))?.status).toBe(404);
    }
    expect((await handler(request("/api/file?path=diagnostics/viewer-upload/05-10-petct/source-files.zip")))?.status).toBe(404);
  });

  test("caches a DICOM file for two days only when ?v= is its stored hash", async () => {
    const handler = createWikiApiHandler(createFakeConvexClient() as never);
    const base = "/api/dicom/file?path=clean-v1%2F06-26-breast-mri%2Fdicoms%2F004013.dcm";
    const matched = await handler(request(`${base}&v=dicomhash1`));
    expect(matched?.status).toBe(200);
    expect(matched!.headers.get("cache-control")).toBe("private, max-age=172800, immutable");
    expect(matched!.headers.get("x-wiki-version")).toBe("match");
    expect(await matched!.text()).toBe("DICM");

    const stale = await handler(request(`${base}&v=older`));
    expect(stale!.headers.get("cache-control")).toBe("private, no-store");
    expect(stale!.headers.get("x-wiki-version")).toBe("mismatch");

    const unversioned = await handler(request(base));
    expect(unversioned!.headers.get("cache-control")).toBe("private, no-store");
    expect(unversioned!.headers.has("x-wiki-version")).toBe(false);
  });
});

test("cold page batches share redaction configuration and keep client caches isolated", async () => {
  async function run() {
    const fake = createFakeConvexClient();
    let siteReads = 0;
    const handler = createWikiApiHandler({
      ...fake,
      async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
        if (getFunctionName(ref) === "sites:gate") {
          siteReads++;
          await Bun.sleep(5);
        }
        if (getFunctionName(ref) === "documents:getBySlug") {
          return { slug: String(args.slug), title: "Fixture", content: "public body", tags: [] };
        }
        return fake.query(ref, args);
      },
    } as never);
    const response = await handler(request(`/api/wiki/pages?slugs=${Array.from({ length: 25 }, (_, i) => `wiki/public-${i}`).join(",")}`));
    expect(response!.status).toBe(200);
    expect((await response!.json()).pages).toHaveLength(25);
    // The gate and redaction share one single-flighted lookup, even on a cold batch.
    expect(siteReads).toBe(1);
  }
  await run();
  await run();
});

test("failed gate and redaction config reads fail closed and are retried", async () => {
  const fake = createFakeConvexClient();
  let siteReads = 0;
  const handler = createWikiApiHandler({
    ...fake,
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "sites:gate" && ++siteReads === 1) throw new Error("config unavailable");
      return fake.query(ref, args);
    },
  } as never);
  // The failed read is never cached: no page body, and the next request reads again.
  expect((await handler(request("/api/wiki/pages?slugs=wiki/public")))!.status).toBe(503);
  const response = await handler(request("/api/wiki/pages?slugs=wiki/public"));
  expect(response!.status).toBe(200);
  expect(siteReads).toBe(2);
  // The redaction policy itself fails closed too (no cached unredacted content).
  const failing = { async query() { throw new Error("config unavailable"); } };
  await expect(redactText(failing as never, "custom", "secret")).rejects.toThrow("config unavailable");
});

test("search reads planned corpus ranges concurrently, follows continuations, and retries a failed corpus", async () => {
  const fake = createFakeConvexClient();
  let failRange = true;
  let inFlight = 0;
  let maxInFlight = 0;
  const reads: string[] = [];
  const handler = createWikiApiHandler({
    ...fake,
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      const name = getFunctionName(ref);
      if (name === "documents:searchCorpusPlan") {
        return { ranges: [{ partition: 0, from: null, to: "b" }, { partition: 0, from: "b", to: "c" }, { partition: 0, from: "c", to: null }], documents: 4, planned: true };
      }
      if (name === "documents:listSearchPages") {
        reads.push(`${args.from}:${args.cursor}`);
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        inFlight--;
        if (args.from === "b" && failRange) throw new Error("range unavailable");
        const page = (slug: string) => ({ slug, title: slug, content: `fixture ${slug}`, contentHash: slug });
        if (args.from === null) return { page: [page("a")], isDone: true, continueCursor: "" };
        if (args.from === "b") return { page: [page("b")], isDone: true, continueCursor: "" };
        return args.cursor === null
          ? { page: [page("c")], isDone: false, continueCursor: "next" }
          : { page: [page("d")], isDone: true, continueCursor: "" };
      }
      return fake.query(ref, args);
    },
  } as never);
  await expect(handler(searchRequest("/api/search?q=fixture"))).rejects.toThrow("range unavailable");
  expect(maxInFlight).toBe(3);
  failRange = false;
  reads.length = 0;
  const response = await handler(searchRequest("/api/search?q=fixture"));
  // Plan order is kept for equal-score ties, across ranges and continuations.
  expect((await response!.json()).results.map((result: { slug: string }) => result.slug)).toEqual(["a", "b", "c", "d"]);
  expect(reads.sort()).toEqual(["b:null", "c:next", "c:null", "null:null"]);
});

test("prepared public search data is reused, but redaction changes and corpus expiry rebuild it", async () => {
  const fake = createFakeConvexClient();
  let corpusLoads = 0;
  let rules = ['/ALPHA/gi=>MASKED'];
  let offset = 0;
  const originalNow = Date.now;
  Date.now = () => originalNow() + offset;
  const handler = createWikiApiHandler({
    ...fake,
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      const name = getFunctionName(ref);
      if (name === "sites:getBySlug") return { slug: args.slug, config: { passwordGate: false, piiPatterns: rules } };
      if (name === "sites:gate") return { passwordGate: false, passwordHash: null, piiPatterns: rules };
      if (name === "documents:listSearchPages") {
        corpusLoads++;
        return { page: [{ slug: "public", title: "Fixture", content: "ALPHA\nBETA", contentHash: "fixture" }], isDone: true, continueCursor: "" };
      }
      return fake.query(ref, args);
    },
  } as never);
  const search = async (q: string) => {
    const response = await handler(searchRequest(`/api/search?q=${q}`));
    expect(response!.status).toBe(200);
    return (await response!.json()).results;
  };
  try {
    expect(await search("ALPHA")).toEqual([]);
    expect((await search("MASKED"))[0].matches).toEqual([{ lineNumber: 1, lineContent: "MASKED", matchStart: 0, matchEnd: 6 }]);
    expect(corpusLoads).toBe(1);
    // Configuration expires independently of the 60-second content cache.
    offset = 15_001;
    rules = ['/BETA/gi=>HIDDEN'];
    expect((await search("ALPHA"))[0].matches[0].lineContent).toBe("ALPHA");
    expect(await search("BETA")).toEqual([]);
    expect(corpusLoads).toBe(2);
    offset += 60_001;
    await search("ALPHA");
    expect(corpusLoads).toBe(3);
  } finally {
    Date.now = originalNow;
  }
});

test("session search reuses the public corpus and reads only authorized sensitive bodies", async () => {
  const fake = createFakeConvexClient({
    deniedSlugs: ["private/plan"],
    extraPages: [{ slug: "private/allowed", title: "Allowed", tags: [], content: "Sensitive allowed note", sensitive: true }],
  });
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const client = {
    ...fake,
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      calls.push({ name: getFunctionName(ref), args });
      return fake.query(ref, args);
    },
  };
  const handler = createWikiApiHandler(client as never);
  const cookie = await signupCookie(handler, "overlay-reader@example.com");
  const search = async (path: string, headers: HeadersInit = {}) => {
    const response = await handler(request(path, { headers }));
    expect(response?.status).toBe(200);
    return (await response!.json()).results.map((result: { slug: string }) => result.slug);
  };

  expect(await search("/api/search?q=public")).toEqual(["wiki/public"]);
  calls.length = 0;
  expect(await search("/api/search?q=note&scope=session", { Cookie: cookie })).toEqual(["private/allowed"]);
  expect(await search("/api/search?q=wiki&scope=session", { Cookie: cookie })).toEqual(["wiki/public"]);

  const bodyReads = calls.filter(call => call.name === "documents:listSearchPages" || call.name === "documents:getBySlug");
  // The public corpus came from the instance cache; no combined sensitive
  // corpus read, no body read of the denied page, and each allowed body once.
  expect(bodyReads.map(call => [call.name, call.args.slug ?? null])).toEqual([
    ["documents:getBySlug", "private/allowed"],
    ["documents:getBySlug", "private/shared"],
  ]);
  expect(calls.some(call => call.name === "access:canUserAccessSlug")).toBe(false);
  expect(calls.filter(call => call.name === "access:listAllowedSensitiveManifestPage")).toHaveLength(2);
});

test("session search redacts sensitive pages and never reuses one reader's grants for another", async () => {
  const fake = createFakeConvexClient();
  const denied = new Set<string>();
  const handler = createWikiApiHandler({
    ...fake,
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "access:listAllowedSensitiveManifestPage") {
        const result = await fake.query(ref, args) as { page: Array<{ slug: string }> };
        return { ...result, page: result.page.filter(page => !denied.has(`${String(args.userId)}:${page.slug}`)) };
      }
      return fake.query(ref, args);
    },
  } as never);
  const first = await signupCookie(handler, "grant-one@example.com");
  const second = await signupCookie(handler, "grant-two@example.com");
  denied.add("user_2:private/plan");
  const search = async (cookie: string) => {
    const response = await handler(request("/api/search?q=sensitive%20note&scope=session", { headers: { Cookie: cookie } }));
    return (await response!.json()).results as Array<{ slug: string; matches: Array<{ lineContent: string }> }>;
  };

  const allowed = await search(first);
  expect(allowed.map(result => result.slug)).toEqual(["private/plan"]);
  expect(allowed[0]!.matches[0]!.lineContent).not.toContain("88855655");
  expect(await search(second)).toEqual([]);
});

test("an expired public corpus is served immediately while it reloads", async () => {
  const fake = createFakeConvexClient();
  let corpusLoads = 0;
  let release: (() => void) | undefined;
  let offset = 0;
  const originalNow = Date.now;
  Date.now = () => originalNow() + offset;
  const handler = createWikiApiHandler({
    ...fake,
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      if (getFunctionName(ref) === "documents:listSearchPages" && ++corpusLoads === 2) {
        await new Promise<void>(resolve => { release = resolve; });
      }
      return fake.query(ref, args);
    },
  } as never);
  try {
    expect((await handler(searchRequest("/api/search?q=public")))!.status).toBe(200);
    offset = 61_000;
    const response = await handler(searchRequest("/api/search?q=public"));
    expect(response!.headers.get("x-wiki-search-completeness")).toBe("exhaustive");
    expect((await response!.json()).results.map((result: { slug: string }) => result.slug)).toEqual(["wiki/public"]);
    expect(corpusLoads).toBe(2);
    release!();
  } finally {
    Date.now = originalNow;
  }
});

test("a public corpus refresh re-reads only ranges whose fingerprint changed", async () => {
  const fake = createFakeConvexClient();
  let offset = 0;
  const originalNow = Date.now;
  Date.now = () => originalNow() + offset;
  const fingerprints = { a: "fa", b: "fb" };
  const reads: string[] = [];
  const handler = createWikiApiHandler({
    ...fake,
    async query(ref: FunctionReference<"query">, args: Record<string, unknown>) {
      const name = getFunctionName(ref);
      if (name === "documents:searchCorpusPlan") {
        return { ranges: [{ partition: 0, from: null, to: "b", fingerprint: fingerprints.a }, { partition: 0, from: "b", to: null, fingerprint: fingerprints.b }], documents: 2, planned: true };
      }
      if (name === "documents:listSearchPages") {
        const slug = args.from === null ? "a" : "b";
        reads.push(slug);
        return { page: [{ slug, title: slug, content: `needle ${slug} ${fingerprints[slug]}`, contentHash: fingerprints[slug] }], isDone: true, continueCursor: "" };
      }
      return fake.query(ref, args);
    },
  } as never);
  const lines = async () => {
    const response = await handler(searchRequest("/api/search?q=needle"));
    return (await response!.json()).results.map((result: { matches: Array<{ lineContent: string }> }) => result.matches[0]!.lineContent);
  };
  try {
    expect(await lines()).toEqual(["needle a fa", "needle b fb"]);
    expect(reads).toEqual(["a", "b"]);
    fingerprints.b = "fb2";
    offset = 61_000;
    await lines(); // stale; starts the background refresh
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(reads).toEqual(["a", "b", "b"]);
    expect(await lines()).toEqual(["needle a fa", "needle b fb2"]);
  } finally {
    Date.now = originalNow;
  }
});

test("manifest validation uses two backend queries (three on a v2 site's first request) and reads no document pages", async () => {
  const saved = process.env.WIKI_PREFETCH_SECRET;
  process.env.WIKI_PREFETCH_SECRET = "synthetic-manifest-http-key-00000000000000";
  const calls: string[] = [];
  const base = createFakeConvexClient();
  try {
    const client = { ...base, query: async (ref: FunctionReference<"query">, args: Record<string, unknown>) => {
      const name = getFunctionName(ref);
      calls.push(name);
      if (name === "manifestCache:current") return { hash: "current-manifest", url: "https://must-not-fetch.invalid/snapshot" };
      if (name === "manifestChunks:currentRoot") return { format: 2, root: null };
      return base.query(ref, args);
    } };
    const handler = createWikiApiHandler(client as never);
    const validate = () => handler(request("/api/wiki/manifest", { headers: { "if-none-match": '\"current-manifest\"' } }));
    const response = await validate();
    expect(response?.status).toBe(304);
    expect(response?.headers.get("x-wiki-manifest-source")).toBe("snapshot");
    expect(calls).toEqual(["sites:gate", "manifestChunks:currentRoot", "manifestCache:current"]);
    // A format-2 answer is remembered: the next validation skips the v3 check
    // (and the gate configuration is cached).
    calls.length = 0;
    expect((await validate())?.status).toBe(304);
    expect(calls).toEqual(["manifestCache:current"]);
  } finally {
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
    else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});

test("a snapshot miss serves the live manifest without awaiting the build request", async () => {
  const saved = process.env.WIKI_PREFETCH_SECRET;
  process.env.WIKI_PREFETCH_SECRET = "synthetic-manifest-http-key-00000000000000";
  const base = createFakeConvexClient();
  let buildRequests = 0;
  try {
    const client = { ...base,
      query: async (ref: FunctionReference<"query">, args: Record<string, unknown>) =>
        getFunctionName(ref) === "manifestCache:current" ? null : base.query(ref, args),
      mutation: async (ref: FunctionReference<"mutation">, args: Record<string, unknown>) => {
        if (getFunctionName(ref) !== "manifestCache:requestBuild") return base.mutation(ref, args);
        buildRequests++;
        return new Promise(() => {}); // A build request that never settles.
      } };
    const handler = createWikiApiHandler(client as never);
    for (let i = 0; i < 3; i++) {
      const response = await handler(request("/api/wiki/manifest"));
      expect(response?.status).toBe(200);
      expect(response?.headers.get("x-wiki-manifest-source")).not.toBe("snapshot");
    }
    expect(buildRequests).toBe(1); // Throttled per site and instance.
  } finally {
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
    else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});

test("session manifests look the session up once and deny without a cookie", async () => {
  const base = createFakeConvexClient();
  let sessionLookups = 0;
  const client = { ...base, query: async (ref: FunctionReference<"query">, args: Record<string, unknown>) => {
    if (getFunctionName(ref) === "users:getSessionUser") sessionLookups++;
    return base.query(ref, args);
  } };
  const handler = createWikiApiHandler(client as never);
  const cookie = await signupCookie(handler, "overlap@example.com");
  sessionLookups = 0;
  const response = await handler(request("/api/wiki/manifest?scope=session", { headers: { Cookie: cookie } }));
  expect(response?.status).toBe(200);
  expect(sessionLookups).toBe(1);
  // No cookie: nothing to look up, and the session scope stays denied.
  sessionLookups = 0;
  expect((await handler(request("/api/wiki/manifest?scope=session")))?.status).toBe(401);
  expect(sessionLookups).toBe(0);
});

test("education manifests are served from the public snapshot and match the live path", async () => {
  const saved = process.env.WIKI_PREFETCH_SECRET;
  const originalFetch = globalThis.fetch;
  process.env.WIKI_PREFETCH_SECRET = "synthetic-manifest-http-key-00000000000000";
  const lesson = "wiki/education/oncology-101/index";
  const base = createFakeConvexClient({ passwordGate: true,
    extraPages: [{ slug: lesson, title: "Oncology 101", content: "Lesson", tags: [] },
      { slug: "wiki/updates/week-13", title: "Updates", content: "Update", tags: [] }],
    extraAssets: [{ path: "wiki/education/oncology-101/handout.pdf", ownerSlugs: [lesson], sensitive: false, blobUrl: "data:application/pdf;base64,AA==" }] });
  let storageReads = 0;
  try {
    const strip = (json: string) => JSON.stringify({ ...JSON.parse(json), generatedAt: undefined });
    const live = await (await createWikiApiHandler(base as never)(request("/api/education/manifest")))!;
    expect(live.headers.get("x-wiki-manifest-source")).toBe("manifest");
    const liveJson = await live.text();
    const publicJson = await (await createWikiApiHandler(base as never)(request("/api/wiki/manifest?scope=public", { headers: { Cookie: await gateCookie(createWikiApiHandler(base as never)) } })))!.text();
    const hash = JSON.parse(publicJson).manifestHash as string;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input) !== "https://storage.invalid/snapshot") return originalFetch(input);
      storageReads++;
      return new Response(publicJson);
    }) as typeof fetch;
    const client = { ...base, query: async (ref: FunctionReference<"query">, args: Record<string, unknown>) =>
      getFunctionName(ref) === "manifestCache:current" ? { hash, revision: 0, url: "https://storage.invalid/snapshot" } : base.query(ref, args) };
    const handler = createWikiApiHandler(client as never);
    for (const path of ["/api/education/manifest", "/api/education/manifest?format=full"]) {
      const response = await handler(request(path));
      expect(response?.headers.get("x-wiki-manifest-source")).toMatch(/^snapshot-education/);
      expect(response?.headers.get("cache-control")).toBe("private, no-store");
      expect(strip(await response!.text())).toBe(strip(liveJson));
    }
    expect(storageReads).toBe(1);
    const validated = await handler(request("/api/education/manifest", { headers: { "if-none-match": live.headers.get("etag")! } }));
    expect(validated?.status).toBe(304);
    expect(storageReads).toBe(1);
  } finally {
    globalThis.fetch = originalFetch;
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
    else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});

test("repeat snapshot hits read storage once per hash and representation", async () => {
  const saved = process.env.WIKI_PREFETCH_SECRET;
  const originalFetch = globalThis.fetch;
  process.env.WIKI_PREFETCH_SECRET = "synthetic-manifest-http-key-00000000000000";
  const base = createFakeConvexClient();
  let storageReads = 0;
  try {
    const live = await (await createWikiApiHandler(base as never)(request("/api/wiki/manifest")))!.text();
    const hash = JSON.parse(live).manifestHash as string;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input) !== "https://storage.invalid/snapshot") return originalFetch(input);
      storageReads++;
      return new Response(live);
    }) as typeof fetch;
    const client = { ...base, query: async (ref: FunctionReference<"query">, args: Record<string, unknown>) =>
      getFunctionName(ref) === "manifestCache:current" ? { hash, revision: 0, url: "https://storage.invalid/snapshot" } : base.query(ref, args) };
    const handler = createWikiApiHandler(client as never);
    for (let i = 0; i < 3; i++) {
      const response = await handler(request("/api/wiki/manifest"));
      expect(response?.headers.get("x-wiki-manifest-source")).toBe("snapshot");
      expect(await response!.text()).toBe(live);
    }
    expect(storageReads).toBe(1);
    const compact = await handler(request("/api/wiki/manifest?format=compact-v1"));
    expect((await compact!.json()).wireFormat).toBe("compact-v1");
    expect(storageReads).toBe(2);
    const validated = await handler(request("/api/wiki/manifest?format=compact-v1", { headers: { "if-none-match": `W/"${hash}"` } }));
    expect(validated?.status).toBe(304);
    expect(storageReads).toBe(2);
  } finally {
    globalThis.fetch = originalFetch;
    if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
    else process.env.WIKI_PREFETCH_SECRET = saved;
  }
});

test("PDF navigation opens the viewer without disclosing access and keeps original downloads", async () => {
  const handler = createWikiApiHandler(createFakeConvexClient() as never);
  const view = await handler(request("/api/file?path=sources/public/source.pdf", { headers: { Accept: "text/html" } }));
  expect(view?.status).toBe(302);
  expect(view!.headers.get("location")).toBe("/tools/pdf-viewer?path=sources%2Fpublic%2Fsource.pdf");
  expect(view!.headers.get("cache-control")).toBe("private, no-store");
  // A versioned link keeps its `v`, so the viewer's own fetch is versioned (P11).
  const versioned = await handler(request("/api/file?path=sources/public/source.pdf&v=abc123", { headers: { Accept: "text/html" } }));
  expect(versioned!.headers.get("location")).toBe("/tools/pdf-viewer?path=sources%2Fpublic%2Fsource.pdf&v=abc123");
  expect(versioned!.headers.get("cache-control")).toBe("private, no-store");
  // Restricted and missing PDFs redirect the same way, so the redirect says
  // nothing about existence; the viewer's own fetch is the one that's denied
  // and it offers account sign-in.
  for (const hidden of ["private/plan.pdf", "private/missing.pdf"]) {
    const denied = await handler(request(`/api/file?path=${hidden}`, { headers: { Accept: "text/html" } }));
    expect(denied?.status).toBe(302);
    expect(denied!.headers.get("location")).toBe(`/tools/pdf-viewer?path=${encodeURIComponent(hidden)}`);
    expect(denied!.headers.get("cache-control")).toBe("private, no-store");
    const bytes = await handler(request(`/api/file?path=${hidden}`, { headers: { Accept: "*/*" } }));
    expect(bytes?.status).toBe(404);
  }
  const originalFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(async () => new Response("%PDF-original"), { preconnect: globalThis.fetch.preconnect });
  try {
    for (const suffix of ["", "&raw=1", "&download=1"]) {
      const result = await handler(request(`/api/file?path=sources/public/source.pdf${suffix}`, {
        headers: { Accept: suffix ? "text/html" : "*/*" },
      }));
      expect(result?.status).toBe(200);
      expect(await result!.text()).toBe("%PDF-original");
      expect(result!.headers.get("content-disposition")).toStartWith(suffix.includes("download") ? "attachment;" : "inline;");
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("direct PDF navigation reaches the viewer before sign-in while file bytes stay gated", async () => {
  const handler = createWikiApiHandler(createFakeConvexClient({ passwordGate: true }) as never);
  for (const path of ["private/plan.pdf", "private/missing.pdf"]) {
    const fileUrl = `/api/file?path=${encodeURIComponent(path)}`;
    const view = await handler(request(fileUrl, { headers: { Accept: "text/html" } }));
    expect(view?.status).toBe(302);
    expect(view?.headers.get("location")).toBe(`/tools/pdf-viewer?path=${encodeURIComponent(path)}`);
    expect((await handler(request(fileUrl)))?.status).toBe(401);
    expect((await handler(request(fileUrl + "&download=1", { headers: { Accept: "text/html" } })))?.status).toBe(401);
  }
});

describe("P11 content-addressed private reads", () => {
  const YEAR = "private, max-age=31536000, immutable";
  const versionedAssets: FakeAsset[] = [
    { path: "private/versioned/scan.png", blobUrl: "https://blob.example/versioned-scan.png", ownerSlugs: ["private/plan"], sensitive: true, sizeBytes: 7, contentHash: "scanhash" },
    { path: "private/versioned/denied.png", blobUrl: "https://blob.example/versioned-denied.png", ownerSlugs: ["private/shared"], sensitive: true, sizeBytes: 7, contentHash: "deniedhash" },
    { path: "sources/versioned/public.png", blobUrl: "https://blob.example/versioned-public.png", ownerSlugs: [], sensitive: false, sizeBytes: 6, contentHash: "publichash" },
  ];
  const versionedPages: FakePage[] = [
    { slug: "private/versioned", title: "Versioned", tags: [], content: "# Versioned private", sensitive: true, contentHash: "pagehash" },
  ];
  async function withBlob<T>(run: (fetchCalls: string[]) => Promise<T>) {
    const originalFetch = globalThis.fetch;
    const fetchCalls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(String(input));
      return new Response("bytes!!", { headers: { "Content-Length": "7", ETag: '"blob-etag"' } });
    }) as typeof fetch;
    try { return await run(fetchCalls); } finally { globalThis.fetch = originalFetch; }
  }
  const fileHandler = (deniedSlugs: string[] = ["private/shared"]) => createWikiApiHandler(createFakeConvexClient({
    deniedSlugs, extraAssets: versionedAssets, extraPages: versionedPages, passwordGate: true,
  }) as never);

  test("a matching v on a readable private file caches privately for a year, with an ETag", () => withBlob(async () => {
    const handler = fileHandler();
    const cookie = await signupCookie(handler, "p11-match@example.com");
    const response = await handler(request("/api/file?path=private%2Fversioned%2Fscan.png&v=scanhash", { headers: { Cookie: cookie } }));
    expect(response?.status).toBe(200);
    expect(response!.headers.get("cache-control")).toBe(YEAR);
    expect(response!.headers.get("cache-control")).not.toContain("public");
    expect(response!.headers.get("etag")).toBe('"scanhash"');
    // Content-addressed bytes do not vary on Cookie: the reader rewrites its
    // own cookies while navigating, which would otherwise refetch every image.
    expect(response!.headers.get("vary")).not.toContain("Cookie");
    expect(response!.headers.get("vary")).toContain("Host");
  }));

  test("an unversioned private file keeps the gate's no-store, now with an ETag", () => withBlob(async () => {
    const handler = fileHandler();
    const cookie = await signupCookie(handler, "p11-plain@example.com");
    const response = await handler(request("/api/file?path=private%2Fversioned%2Fscan.png", { headers: { Cookie: cookie } }));
    expect(response!.headers.get("cache-control")).toBe("private, no-store");
    expect(response!.headers.get("etag")).toBe('"scanhash"');
  }));

  test("a mismatched v is served without the long cache", () => withBlob(async () => {
    const handler = fileHandler();
    const cookie = await signupCookie(handler, "p11-mismatch@example.com");
    const response = await handler(request("/api/file?path=private%2Fversioned%2Fscan.png&v=stale", { headers: { Cookie: cookie } }));
    expect(response?.status).toBe(200);
    expect(response!.headers.get("cache-control")).toBe("private, no-store");
    expect(response!.headers.get("x-wiki-version")).toBe("mismatch");
    expect(response!.headers.get("vary")).toContain("Cookie");
  }));

  test("an unauthorized v is a 404 as today, with no long cache and no Blob read", () => withBlob(async (fetchCalls) => {
    const handler = fileHandler();
    const cookie = await signupCookie(handler, "p11-denied@example.com");
    const response = await handler(request("/api/file?path=private%2Fversioned%2Fdenied.png&v=deniedhash", { headers: { Cookie: cookie } }));
    expect(response?.status).toBe(404);
    expect(response!.headers.get("cache-control")).toBe("private, no-store");
    expect(fetchCalls).toEqual([]);
  }));

  test("a gate-only visitor's v on a sensitive file is a 404", () => withBlob(async () => {
    const handler = fileHandler();
    const cookie = await gateCookie(handler);
    const response = await handler(request("/api/file?path=private%2Fversioned%2Fscan.png&v=scanhash", { headers: { Cookie: cookie } }));
    expect(response?.status).toBe(404);
    expect(response!.headers.get("cache-control")).toBe("private, no-store");
  }));

  test("a gated public file with a matching v is private, never public", () => withBlob(async () => {
    const handler = fileHandler();
    const cookie = await gateCookie(handler);
    const response = await handler(request("/api/file?path=sources%2Fversioned%2Fpublic.png&v=publichash", { headers: { Cookie: cookie } }));
    expect(response!.headers.get("cache-control")).toBe(YEAR);
  }));

  test("If-None-Match with the asset hash answers 304 without reading Blob", () => withBlob(async (fetchCalls) => {
    const handler = fileHandler();
    const cookie = await signupCookie(handler, "p11-304@example.com");
    const response = await handler(request("/api/file?path=private%2Fversioned%2Fscan.png", { headers: { Cookie: cookie, "If-None-Match": '"scanhash"' } }));
    expect(response?.status).toBe(304);
    expect(fetchCalls).toEqual([]);
  }));

  test("versioned page reads: match, mismatch, and a reader without access", async () => {
    const allowed = fileHandler([]);
    const cookie = await signupCookie(allowed, "p11-pages@example.com");
    const match = await allowed(request("/api/wiki/pages?scope=session&slugs=private%2Fversioned&v=private%2Fversioned", { headers: { Cookie: cookie } }));
    expect(match!.headers.get("cache-control")).toBe(YEAR);
    const stale = await allowed(request("/api/wiki/pages?scope=session&slugs=private%2Fversioned&v=old", { headers: { Cookie: cookie } }));
    expect(stale!.headers.get("cache-control")).toBe("private, no-store");
    const plain = await allowed(request("/api/wiki/pages?scope=session&slugs=private%2Fversioned", { headers: { Cookie: cookie } }));
    expect(plain!.headers.get("cache-control")).toBe("private, no-store");

    const denied = fileHandler(["private/versioned"]);
    const otherCookie = await signupCookie(denied, "p11-pages-denied@example.com");
    const refused = await denied(request("/api/wiki/pages?scope=session&slugs=private%2Fversioned&v=private%2Fversioned", { headers: { Cookie: otherCookie } }));
    expect(refused!.headers.get("cache-control")).toBe("private, no-store");
    const body = await refused!.json();
    expect(body.pages).toEqual([]);
    expect(JSON.stringify(body)).not.toContain("Versioned private");
  });

  test("sign-out clears the HTTP cache and the session cookie", async () => {
    const handler = fileHandler();
    const cookie = await signupCookie(handler, "p11-signout@example.com");
    const response = await handler(request("/api/auth/signout", { method: "POST", headers: { Cookie: cookie } }));
    expect(response?.status).toBe(200);
    expect(response!.headers.get("clear-site-data")).toBe('"cache"');
    expect(response!.headers.get("cache-control")).toBe("private, no-store");
    expect(response!.headers.get("set-cookie")).toContain("Max-Age=0");
  });
});

describe("W1 chunked manifest routes", () => {
  async function v3Handler(options: Parameters<typeof createFakeConvexClient>[0] = {}) {
    const base = createFakeConvexClient(options);
    const live = await createWikiApiHandler(base as never)(request("/api/wiki/manifest", options.passwordGate
      ? { headers: { Cookie: await gateCookie(createWikiApiHandler(base as never)) } } : {}));
    const liveJson = await live!.text();
    const diana = manifestChunksFromManifest(JSON.parse(liveJson));
    const other = manifestChunksFromManifest({ ...JSON.parse(liveJson), siteSlug: "other", pages: [{ slug: "other/only", title: "Other", tags: [],
      description: null, contentHash: "other-hash", sensitive: false, size: 1 }] });
    const calls: Array<{ fn: string; siteSlug: string; hashes?: number }> = [];
    const backend: ManifestChunksBackend = {
      currentRoot: async (siteSlug) => { calls.push({ fn: "currentRoot", siteSlug }); return { format: 3, root: siteSlug === "diana" ? diana.record : null }; },
      // Hashes are scoped per site, as the Convex query scopes them.
      chunks: async (siteSlug, hashes) => {
        calls.push({ fn: "chunks", siteSlug, hashes: hashes.length });
        const store = siteSlug === "diana" ? diana.chunks : other.chunks;
        return hashes.map(hash => store.get(hash) ?? null);
      },
    };
    return { handler: createWikiApiHandler(base as never, { manifestChunks: backend }), diana, other, liveJson, calls };
  }

  async function withPrefetchSecret<T>(run: () => Promise<T>) {
    const saved = process.env.WIKI_PREFETCH_SECRET;
    process.env.WIKI_PREFETCH_SECRET = "synthetic-manifest-http-key-00000000000000";
    try { return await run(); } finally {
      if (saved === undefined) delete process.env.WIKI_PREFETCH_SECRET;
      else process.env.WIKI_PREFETCH_SECRET = saved;
    }
  }

  test("root=1 serves the root; a legacy client gets the manifest assembled from chunks", () => withPrefetchSecret(async () => {
    const { handler, diana, liveJson } = await v3Handler();
    const root = await handler(request("/api/wiki/manifest?scope=public&format=compact-v1&root=1"));
    expect(root?.status).toBe(200);
    expect(root?.headers.get("x-wiki-manifest-source")).toBe("root");
    expect(root?.headers.get("vary")).toBe("Accept, Accept-Encoding, Host");
    const body = await root!.json();
    expect(body).toMatchObject({ wireFormat: "root-v1", manifestHash: diana.root.rootHash, sections: diana.root.sections });
    const legacy = await handler(request("/api/wiki/manifest"));
    expect(legacy?.headers.get("x-wiki-manifest-source")).toMatch(/^chunks/);
    const strip = (json: string) => ({ ...JSON.parse(json), generatedAt: undefined });
    expect(strip(await legacy!.text())).toEqual(strip(liveJson));
  }));

  test("a chunk needs the site's gate, is immutable and private, and 404s for unknown or another site's hashes", () => withPrefetchSecret(async () => {
    const { handler, diana, other, calls } = await v3Handler({ passwordGate: true });
    const [, hash] = diana.root.sections.pages.entries[0]!;
    const path = `/api/wiki/manifest/chunk/${hash}`;
    const denied = await handler(request(path));
    expect(denied?.status).toBe(401);
    expect(calls.filter(call => call.fn === "chunks")).toHaveLength(0);
    const cookie = await gateCookie(handler);
    const served = await handler(request(path, { headers: { Cookie: cookie } }));
    expect(served?.status).toBe(200);
    expect(await served!.text()).toBe(diana.chunks.get(hash)!.body);
    expect(served?.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(served?.headers.get("x-wiki-version")).toBe("match");
    expect(served?.headers.get("cdn-cache-control")).toBeNull();
    // P11: content-addressed bytes do not vary on Cookie.
    expect(served?.headers.get("vary")?.split(", ")).not.toContain("Cookie");
    expect(served?.headers.get("vary")?.split(", ")).toContain("Host");
    const [, otherHash] = other.root.sections.pages.entries[0]!;
    for (const missing of [otherHash, "f".repeat(24), "not-a-hash"]) {
      const response = await handler(request(`/api/wiki/manifest/chunk/${missing}`, { headers: { Cookie: cookie } }));
      expect(response?.status).toBe(404);
      expect(response?.headers.get("cache-control")).toBe("private, no-store");
    }
    expect(calls.every(call => call.siteSlug === "diana")).toBe(true);
    const batch = await handler(request(`/api/wiki/manifest/chunks?ids=${hash},${otherHash}`, { headers: { Cookie: cookie } }));
    expect(batch?.status).toBe(200);
    expect(batch?.headers.get("cache-control")).toBe("private, no-store");
    const lines = (await batch!.text()).trim().split("\n").map(line => JSON.parse(line));
    expect(lines).toEqual([{ hash, section: "pages", body: diana.chunks.get(hash)!.body }, { hash: otherHash, missing: true }]);
    // Not an education read: on the default site an anonymous reader stays denied.
    expect((await handler(request(`/api/wiki/manifest/chunks?ids=${hash}`)))?.status).toBe(401);
    expect((await handler(request(path, { method: "POST", headers: { Cookie: cookie } })))?.status).toBe(405);
  }));

  test("an ungated site serves chunks with the same versioned headers", () => withPrefetchSecret(async () => {
    const { handler, diana } = await v3Handler();
    const [, hash] = diana.root.sections.assets.entries[0] ?? diana.root.sections.pages.entries[0]!;
    const served = await handler(request(`/api/wiki/manifest/chunk/${hash}`));
    expect(served?.status).toBe(200);
    expect(served?.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(served?.headers.get("etag")).toBe(`W/"${hash}"`);
  }));
});
