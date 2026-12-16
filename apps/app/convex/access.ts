/* eslint-disable no-restricted-syntax */
import { v } from "convex/values";
import { mutation, query, type MutationCtx, type QueryCtx } from "./lib/serviceFunctions";
import { requireSite, rowBelongsToSite, type SiteCtx } from "./lib/site";
import type { Doc, Id } from "./_generated/dataModel";
import { canAccessWithoutProtectedRule } from "./lib/accessPolicy";
import { findDocumentMetadata, paginateDocumentMetadata, type DocumentMetadata } from "./lib/documentMeta";
import { bumpAccessRevision, manifestFence } from "./lib/accessRevision";
import { manifestFormat } from "./lib/manifestRoot";
import { assetPathToSiblingSlug, hasCompleteAssetVisibility } from "./lib/assetVisibility";

function pathAllowed(path: string, patterns: string[]) {
  return patterns.some((pattern) => {
    if (pattern === "*") return true;
    const normalized = pattern.endsWith("*") ? pattern.slice(0, -1) : pattern;
    return path.startsWith(normalized);
  });
}

function cleanList(values: string[] | undefined) {
  return Array.from(
    new Set(
      (values ?? [])
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  );
}

function cleanTags(values: string[] | undefined) {
  return cleanList(values).map((tag) => tag.toLowerCase());
}

const LEGACY_SENSITIVE_INCLUDE_TAGS = new Map([
  ["echo-sensitive", "echo"],
  ["serova-sensitive", "serova"],
]);

function documentTagMatchesRuleTag(
  ruleTag: string,
  documentTags: Set<string>,
  sensitiveInclude: Set<string>,
) {
  const legacyAlias = LEGACY_SENSITIVE_INCLUDE_TAGS.get(ruleTag);
  if (legacyAlias) {
    return documentTags.has(ruleTag) || sensitiveInclude.has(legacyAlias);
  }

  if (documentTags.has(ruleTag) || sensitiveInclude.has(ruleTag)) {
    return true;
  }

  for (const [legacyTag, canonicalTag] of LEGACY_SENSITIVE_INCLUDE_TAGS) {
    if (canonicalTag === ruleTag && documentTags.has(legacyTag)) {
      return true;
    }
  }

  return false;
}

function cleanEmailPatterns(values: string[] | undefined) {
  return cleanList(values).map((pattern) => pattern.toLowerCase());
}

function emailMatchesPattern(email: string, pattern: string) {
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedPattern = pattern.trim().toLowerCase();
  const emailDomain = normalizedEmail.split("@")[1] ?? "";

  if (!normalizedEmail || !normalizedPattern || !emailDomain) return false;

  if (normalizedPattern.startsWith("*@")) {
    return emailDomain === normalizedPattern.slice(2);
  }

  if (normalizedPattern.startsWith("@")) {
    return emailDomain === normalizedPattern.slice(1);
  }

  if (!normalizedPattern.includes("@")) {
    return emailDomain === normalizedPattern;
  }

  return normalizedEmail === normalizedPattern;
}

// Password signup never verified that the registrant owns the address, so a
// role's "Auto-assign emails" pattern would grant it to anyone who typed a
// matching string (audit V-2). Patterns apply to accounts that existed when
// this was introduced, and to accounts whose email an identity provider has
// verified (Google sign-in sets `emailVerifiedAt`); other accounts get roles
// by explicit admin assignment.
export const EMAIL_PATTERN_GRANTS_BEFORE = 1791180325000;

// Addresses the owner has explicitly accepted unverified auto-assignment for;
// their exact-address patterns apply regardless of account age.
export const TRUSTED_NEW_ACCOUNT_EMAILS = [
  "paulinapaiz02@gmail.com",
  "tdeshpande@gmail.com",
  "bernardo@kernis.bio",
  "amber@kernis.bio",
];

function roleMatchesEmail(role: Doc<"roles">, user: Pick<Doc<"users">, "email" | "createdAt" | "emailVerifiedAt">) {
  if (
    user.createdAt >= EMAIL_PATTERN_GRANTS_BEFORE &&
    !user.emailVerifiedAt &&
    !TRUSTED_NEW_ACCOUNT_EMAILS.includes(user.email.trim().toLowerCase())
  ) {
    return false;
  }
  return cleanEmailPatterns(role.emailPatterns).some((pattern) =>
    emailMatchesPattern(user.email, pattern),
  );
}

type PermissionRule = Pick<
  Doc<"rolePermissions">,
  | "pathPattern"
  | "includePathPatterns"
  | "excludePathPatterns"
  | "includeTags"
  | "excludeTags"
>;

function ruleMatchesSlug(
  rule: PermissionRule,
  slug: string,
  documentTags: string[],
  documentSensitiveInclude: string[] = [],
) {
  const includePathPatterns = cleanList([
    ...(rule.pathPattern ? [rule.pathPattern] : []),
    ...(rule.includePathPatterns ?? []),
  ]);
  const excludePathPatterns = cleanList(rule.excludePathPatterns);
  const includeTags = cleanTags(rule.includeTags);
  const excludeTags = cleanTags(rule.excludeTags);
  const tagSet = new Set(
    documentTags.map((tag) => tag.trim().toLowerCase()),
  );
  const sensitiveIncludeSet = new Set(
    documentSensitiveInclude.map((tag) => tag.trim().toLowerCase()),
  );
  const pathMatches =
    includePathPatterns.length === 0 || pathAllowed(slug, includePathPatterns);
  const pathExcluded =
    excludePathPatterns.length > 0 && pathAllowed(slug, excludePathPatterns);
  const includeMatches =
    includeTags.length === 0 ||
    includeTags.some((tag) =>
      documentTagMatchesRuleTag(tag, tagSet, sensitiveIncludeSet),
    );
  const excludeMatches = excludeTags.some((tag) =>
    documentTagMatchesRuleTag(tag, tagSet, sensitiveIncludeSet),
  );

  return pathMatches && includeMatches && !pathExcluded && !excludeMatches;
}

// Access needs only slug, sensitivity and tags; read the body-free projection
// once the site's documentMeta backfill is complete.
async function findDocumentBySlug(ctx: QueryCtx, site: SiteCtx, slug: string) {
  return await findDocumentMetadata(ctx, site, slug);
}

function summarizePermissions(permissions: Doc<"rolePermissions">[]) {
  const includePathPatterns = cleanList(
    permissions.flatMap((permission) => [
      ...(permission.pathPattern ? [permission.pathPattern] : []),
      ...(permission.includePathPatterns ?? []),
    ]),
  );
  const excludePathPatterns = cleanList(
    permissions.flatMap((permission) => permission.excludePathPatterns ?? []),
  );
  return {
    rules: permissions.map((permission) => ({
      pathPattern: permission.pathPattern ?? "",
      includePathPatterns: cleanList([
        ...(permission.pathPattern ? [permission.pathPattern] : []),
        ...(permission.includePathPatterns ?? []),
      ]),
      excludePathPatterns: cleanList(permission.excludePathPatterns),
      includeTags: cleanTags(permission.includeTags),
      excludeTags: cleanTags(permission.excludeTags),
    })),
    permissions: includePathPatterns,
    pathPatterns: includePathPatterns,
    includePathPatterns,
    excludePathPatterns,
    includeTags: cleanTags(permissions.flatMap((permission) => permission.includeTags ?? [])),
    excludeTags: cleanTags(permissions.flatMap((permission) => permission.excludeTags ?? [])),
  };
}

async function replaceRolePermissions(
  ctx: MutationCtx,
  site: SiteCtx,
  roleId: Id<"roles">,
  {
    pathPatterns,
    includePathPatterns,
    excludePathPatterns,
    includeTags,
    excludeTags,
  }: {
    pathPatterns?: string[];
    includePathPatterns?: string[];
    excludePathPatterns?: string[];
    includeTags?: string[];
    excludeTags?: string[];
  },
) {
  const existing = site.siteId
    ? await ctx.db
        .query("rolePermissions")
        .withIndex("by_site_role", (q) =>
          q.eq("siteId", site.siteId!).eq("roleId", roleId),
        )
        .collect()
    : await ctx.db
        .query("rolePermissions")
        .withIndex("by_role", (q) => q.eq("roleId", roleId))
        .collect();

  for (const permission of existing) {
    if (rowBelongsToSite(permission, site)) {
      await ctx.db.delete(permission._id);
    }
  }

  const cleanedIncludePaths = cleanList([
    ...(pathPatterns ?? []),
    ...(includePathPatterns ?? []),
  ]);
  const cleanedExcludePaths = cleanList(excludePathPatterns);
  const cleanedIncludeTags = cleanTags(includeTags);
  const cleanedExcludeTags = cleanTags(excludeTags);
  const now = Date.now();

  if (
    cleanedIncludePaths.length === 0 &&
    cleanedIncludeTags.length === 0
  ) {
    return;
  }

  await ctx.db.insert("rolePermissions", {
    ...(site.siteId ? { siteId: site.siteId } : {}),
    roleId,
    ...(cleanedIncludePaths.length
      ? { includePathPatterns: cleanedIncludePaths }
      : {}),
    ...(cleanedExcludePaths.length
      ? { excludePathPatterns: cleanedExcludePaths }
      : {}),
    ...(cleanedIncludeTags.length ? { includeTags: cleanedIncludeTags } : {}),
    ...(cleanedExcludeTags.length ? { excludeTags: cleanedExcludeTags } : {}),
    createdAt: now,
  });
}

async function clearRoleAssignmentsForUser(
  ctx: MutationCtx,
  site: SiteCtx,
  userId: Id<"users">,
) {
  const assignments = site.siteId
    ? await ctx.db
        .query("userRoles")
        .withIndex("by_site_user", (q) =>
          q.eq("siteId", site.siteId!).eq("userId", userId),
        )
        .collect()
    : await ctx.db
        .query("userRoles")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();

  for (const assignment of assignments) {
    if (rowBelongsToSite(assignment, site)) {
      await ctx.db.delete(assignment._id);
    }
  }
}

async function setRoleForSiteUser(
  ctx: MutationCtx,
  site: SiteCtx,
  userId: Id<"users">,
  roleId?: Id<"roles">,
) {
  const user = await ctx.db.get(userId);
  if (!user || !rowBelongsToSite(user, site)) {
    throw new Error("user does not belong to this site");
  }

  await clearRoleAssignmentsForUser(ctx, site, userId);

  if (!roleId) return null;

  return await ctx.db.insert("userRoles", {
    ...(site.siteId ? { siteId: site.siteId } : {}),
    userId,
    roleId,
    createdAt: Date.now(),
  });
}

// Role rules are tenant-scoped. Read them through the siteId-prefixed indexes
// rather than scanning every tenant's rows; an unresolved site has none.
async function siteRoles(ctx: QueryCtx, site: SiteCtx) {
  if (!site.siteId) return [];
  return await ctx.db.query("roles").withIndex("by_site_name", (q) => q.eq("siteId", site.siteId!)).collect();
}

async function sitePermissions(ctx: QueryCtx, site: SiteCtx) {
  if (!site.siteId) return [];
  return await ctx.db.query("rolePermissions").withIndex("by_site_role", (q) => q.eq("siteId", site.siteId!)).collect();
}

async function deleteUserSessions(ctx: MutationCtx, site: SiteCtx, userId: Id<"users">) {
  const sessions = await ctx.db.query("userSessions").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
  let revoked = 0;
  for (const session of sessions) {
    if (!rowBelongsToSite(session, site)) continue;
    await ctx.db.delete(session._id);
    revoked += 1;
  }
  return revoked;
}

export const listUsersWithRoles = query({
  args: { siteSlug: v.optional(v.string()) },
  handler: async (ctx, { siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const users = site.siteId
      ? await ctx.db.query("users").withIndex("by_site_email", (q) => q.eq("siteId", site.siteId!)).collect()
      : [];

    const assignments = site.siteId
      ? await ctx.db.query("userRoles").withIndex("by_site_user", (q) => q.eq("siteId", site.siteId!)).collect()
      : [];

    const rolesById = new Map();
    for (const role of await siteRoles(ctx, site)) {
      if (rowBelongsToSite(role, site)) rolesById.set(role._id, role);
    }

    const rolesByUser = new Map<string, string[]>();
    const roleIdsByUser = new Map<string, string[]>();
    for (const a of assignments) {
      if (!rowBelongsToSite(a, site)) continue;
      const role = rolesById.get(a.roleId);
      if (!role) continue;
      const list = rolesByUser.get(a.userId) ?? [];
      list.push(role.name);
      rolesByUser.set(a.userId, list);
      const idList = roleIdsByUser.get(a.userId) ?? [];
      idList.push(String(role._id));
      roleIdsByUser.set(a.userId, idList);
    }

    return users
      .filter((user) => rowBelongsToSite(user, site))
      .map((user) => {
        const roleNames = new Set(rolesByUser.get(user._id) ?? []);
        const roleIds = new Set(roleIdsByUser.get(user._id) ?? []);

        for (const role of rolesById.values()) {
          if (!roleMatchesEmail(role, user)) continue;
          roleNames.add(role.name);
          roleIds.add(String(role._id));
        }

        return {
          _id: user._id,
          email: user.email,
          name: user.name ?? null,
          roles: Array.from(roleNames),
          roleIds: Array.from(roleIds),
        };
      });
  },
});

export const listRoles = query({
  args: { siteSlug: v.optional(v.string()) },
  handler: async (ctx, { siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const roles = await siteRoles(ctx, site);
    const permissions = await sitePermissions(ctx, site);
    return roles
      .filter((r) => rowBelongsToSite(r, site))
      .map((role) => {
        const rolePermissions = permissions.filter(
          (p) => p.roleId === role._id && rowBelongsToSite(p, site),
        );
        return {
          ...role,
          ...summarizePermissions(rolePermissions),
          emailPatterns: cleanEmailPatterns(role.emailPatterns),
        };
      });
  },
});

export const createRole = mutation({
  args: {
    name: v.string(),
    description: v.optional(v.string()),
    pathPatterns: v.optional(v.array(v.string())),
    includePathPatterns: v.optional(v.array(v.string())),
    excludePathPatterns: v.optional(v.array(v.string())),
    includeTags: v.optional(v.array(v.string())),
    excludeTags: v.optional(v.array(v.string())),
    emailPatterns: v.optional(v.array(v.string())),
    siteSlug: v.optional(v.string()),
  },
  handler: async (
    ctx,
    {
      name,
      description,
      pathPatterns,
      includePathPatterns,
      excludePathPatterns,
      includeTags,
      excludeTags,
      emailPatterns,
      siteSlug,
    },
  ) => {
    const site = await requireSite(ctx, siteSlug);
    const roleId = await ctx.db.insert("roles", {
      ...(site.siteId ? { siteId: site.siteId } : {}),
      name,
      description,
      emailPatterns: cleanEmailPatterns(emailPatterns),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await replaceRolePermissions(ctx, site, roleId, {
      pathPatterns,
      includePathPatterns,
      excludePathPatterns,
      includeTags,
      excludeTags,
    });
    await bumpAccessRevision(ctx, site.siteId);
    return roleId;
  },
});

export const updateRole = mutation({
  args: {
    roleId: v.id("roles"),
    name: v.string(),
    description: v.optional(v.string()),
    pathPatterns: v.optional(v.array(v.string())),
    includePathPatterns: v.optional(v.array(v.string())),
    excludePathPatterns: v.optional(v.array(v.string())),
    includeTags: v.optional(v.array(v.string())),
    excludeTags: v.optional(v.array(v.string())),
    emailPatterns: v.optional(v.array(v.string())),
    siteSlug: v.optional(v.string()),
  },
  handler: async (
    ctx,
    {
      roleId,
      name,
      description,
      pathPatterns,
      includePathPatterns,
      excludePathPatterns,
      includeTags,
      excludeTags,
      emailPatterns,
      siteSlug,
    },
  ) => {
    const site = await requireSite(ctx, siteSlug);
    const role = await ctx.db.get(roleId);
    if (!role || !rowBelongsToSite(role, site)) {
      throw new Error("role does not belong to this site");
    }

    await ctx.db.patch(roleId, {
      name: name.trim(),
      description: description?.trim() || undefined,
      emailPatterns: cleanEmailPatterns(emailPatterns),
      updatedAt: Date.now(),
    });
    await replaceRolePermissions(ctx, site, roleId, {
      pathPatterns,
      includePathPatterns,
      excludePathPatterns,
      includeTags,
      excludeTags,
    });
    await bumpAccessRevision(ctx, site.siteId);
    return roleId;
  },
});

export const deleteRole = mutation({
  args: { roleId: v.id("roles"), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { roleId, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const role = await ctx.db.get(roleId);
    if (!role || !rowBelongsToSite(role, site)) {
      throw new Error("role does not belong to this site");
    }

    const permissions = site.siteId
      ? await ctx.db
          .query("rolePermissions")
          .withIndex("by_site_role", (q) =>
            q.eq("siteId", site.siteId!).eq("roleId", roleId),
          )
          .collect()
      : await ctx.db
          .query("rolePermissions")
          .withIndex("by_role", (q) => q.eq("roleId", roleId))
          .collect();
    for (const permission of permissions) {
      if (rowBelongsToSite(permission, site)) await ctx.db.delete(permission._id);
    }

    const assignments = site.siteId
      ? await ctx.db
          .query("userRoles")
          .withIndex("by_site_role", (q) => q.eq("siteId", site.siteId!).eq("roleId", roleId))
          .collect()
      : [];
    for (const assignment of assignments) {
      if (assignment.roleId === roleId && rowBelongsToSite(assignment, site)) {
        await ctx.db.delete(assignment._id);
      }
    }

    await ctx.db.delete(roleId);
    await bumpAccessRevision(ctx, site.siteId);
    return roleId;
  },
});

export const assignRoleToUser = mutation({
  args: { userId: v.id("users"), roleId: v.id("roles"), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { userId, roleId, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const existing = await ctx.db
      .query("userRoles")
      .withIndex("by_user_role", (q) => q.eq("userId", userId).eq("roleId", roleId))
      .first();
    if (existing && rowBelongsToSite(existing, site)) return existing._id;
    const assignmentId = await ctx.db.insert("userRoles", {
      ...(site.siteId ? { siteId: site.siteId } : {}),
      userId,
      roleId,
      createdAt: Date.now(),
    });
    await bumpAccessRevision(ctx, site.siteId);
    return assignmentId;
  },
});

export const setRoleForUser = mutation({
  args: { userId: v.id("users"), roleId: v.optional(v.id("roles")), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { userId, roleId, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    if (roleId) {
      const role = await ctx.db.get(roleId);
      if (!role || !rowBelongsToSite(role, site)) {
        throw new Error("role does not belong to this site");
      }
    }

    const assignmentId = await setRoleForSiteUser(ctx, site, userId, roleId);
    await bumpAccessRevision(ctx, site.siteId);
    return assignmentId;
  },
});

export const setRoleForUsers = mutation({
  args: {
    userIds: v.array(v.id("users")),
    roleId: v.optional(v.id("roles")),
    siteSlug: v.optional(v.string()),
  },
  handler: async (ctx, { userIds, roleId, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    if (roleId) {
      const role = await ctx.db.get(roleId);
      if (!role || !rowBelongsToSite(role, site)) {
        throw new Error("role does not belong to this site");
      }
    }

    let updated = 0;
    for (const userId of Array.from(new Set(userIds))) {
      await setRoleForSiteUser(ctx, site, userId, roleId);
      updated += 1;
    }
    if (updated) await bumpAccessRevision(ctx, site.siteId);
    return { updated };
  },
});

export const deleteUsers = mutation({
  args: {
    userIds: v.array(v.id("users")),
    siteSlug: v.optional(v.string()),
  },
  handler: async (ctx, { userIds, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    let deleted = 0;
    let revokedSessions = 0;

    for (const userId of Array.from(new Set(userIds))) {
      const user = await ctx.db.get(userId);
      if (!user || !rowBelongsToSite(user, site)) {
        throw new Error("user does not belong to this site");
      }

      await clearRoleAssignmentsForUser(ctx, site, userId);

      revokedSessions += await deleteUserSessions(ctx, site, userId);

      if (site.siteId) {
        const siteId = site.siteId;
        const requests = await ctx.db.query("pdfAccessRequests")
          .withIndex("by_site_user_path", q => q.eq("siteId", siteId).eq("userId", userId))
          .collect();
        await Promise.all(requests.map(request => ctx.db.delete(request._id)));
      }
      await ctx.db.delete(userId);
      deleted += 1;
    }
    if (deleted) await bumpAccessRevision(ctx, site.siteId);

    return { deleted, revokedSessions };
  },
});

export const requestPdfAccess = mutation({
  args: { siteSlug: v.string(), userId: v.id("users"), path: v.string() },
  handler: async (ctx, { siteSlug, userId, path }) => {
    const site = await requireSite(ctx, siteSlug);
    const user = await ctx.db.get(userId);
    const siteId = site.siteId;
    if (!siteId || !user || !rowBelongsToSite(user, site)) return false;

    const existing = await ctx.db.query("pdfAccessRequests")
      .withIndex("by_site_user_path", q => q.eq("siteId", siteId).eq("userId", userId).eq("path", path))
      .first();
    if (!existing) await ctx.db.insert("pdfAccessRequests", { siteId, userId, path });
    return true;
  },
});

export const listPdfAccessRequests = query({
  args: { siteSlug: v.string() },
  handler: async (ctx, { siteSlug }) => {
    const { siteId } = await requireSite(ctx, siteSlug);
    if (!siteId) return [];
    const requests = await ctx.db.query("pdfAccessRequests")
      .withIndex("by_site", q => q.eq("siteId", siteId))
      .order("desc")
      .collect();
    return requests.map(request => ({
      id: request._id,
      userId: request.userId,
      path: request.path,
      requestedAt: request._creationTime,
    }));
  },
});

export const canUserAccessSlug = query({
  args: { userId: v.id("users"), slug: v.string(), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { userId, slug, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const roles = await siteRoles(ctx, site);
    const rolesById = new Map();
    for (const role of roles) {
      if (rowBelongsToSite(role, site)) rolesById.set(role._id, role);
    }
    const doc = await findDocumentBySlug(ctx, site, slug);
    const documentTags = doc?.tags ?? [];
    const documentSensitiveInclude = doc?.sensitiveInclude ?? [];
    const protectedRules = (await sitePermissions(ctx, site)).filter(
      (permission) =>
        rowBelongsToSite(permission, site) && rolesById.has(permission.roleId),
    );
    if (
      !protectedRules.some((rule) =>
        ruleMatchesSlug(rule, slug, documentTags, documentSensitiveInclude),
      )
    ) {
      return canAccessWithoutProtectedRule({
        documentExists: doc !== null,
        sensitive: doc?.sensitive === true,
      });
    }

    const assignments = site.siteId
      ? await ctx.db
          .query("userRoles")
          .withIndex("by_site_user", (q) =>
            q.eq("siteId", site.siteId!).eq("userId", userId),
          )
          .collect()
      : await ctx.db
          .query("userRoles")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect();
    const user = await ctx.db.get(userId);
    const allowedRoleIds = new Set<string>();
    for (const assignment of assignments) {
      if (
        rowBelongsToSite(assignment, site) &&
        rolesById.has(assignment.roleId)
      ) {
        allowedRoleIds.add(String(assignment.roleId));
      }
    }
    if (user && rowBelongsToSite(user, site)) {
      for (const role of rolesById.values()) {
        if (roleMatchesEmail(role, user)) {
          allowedRoleIds.add(String(role._id));
        }
      }
    }
    const rules: PermissionRule[] = [];
    for (const roleId of allowedRoleIds) {
      const typedRoleId = roleId as Id<"roles">;
      const perms = site.siteId
        ? await ctx.db
            .query("rolePermissions")
            .withIndex("by_site_role", (q) =>
              q.eq("siteId", site.siteId!).eq("roleId", typedRoleId),
            )
            .collect()
        : await ctx.db
            .query("rolePermissions")
            .withIndex("by_role", (q) => q.eq("roleId", typedRoleId))
            .collect();
      for (const p of perms) if (rowBelongsToSite(p, site)) rules.push(p);
    }
    return rules.some((rule) =>
      ruleMatchesSlug(rule, slug, documentTags, documentSensitiveInclude),
    );
  },
});

// Reuse the batch policy for already-read documents; it never accepts policy
// metadata from the browser or caches an authorization decision.
export async function createDocumentAccessCheck(ctx: QueryCtx, site: SiteCtx, userId: Id<"users">) {
  const roles = await siteRoles(ctx, site);
  const rolesById = new Map();
  for (const role of roles) {
    if (rowBelongsToSite(role, site)) rolesById.set(role._id, role);
  }
  const protectedRules = (await sitePermissions(ctx, site)).filter(
    (permission) =>
      rowBelongsToSite(permission, site) && rolesById.has(permission.roleId),
  );

  const assignments = site.siteId
    ? await ctx.db
        .query("userRoles")
        .withIndex("by_site_user", (q) =>
          q.eq("siteId", site.siteId!).eq("userId", userId),
        )
        .collect()
    : await ctx.db
        .query("userRoles")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();
  const user = await ctx.db.get(userId);
  const allowedRoleIds = new Set<string>();
  for (const assignment of assignments) {
    if (
      rowBelongsToSite(assignment, site) &&
      rolesById.has(assignment.roleId)
    ) {
      allowedRoleIds.add(String(assignment.roleId));
    }
  }
  if (user && rowBelongsToSite(user, site)) {
    for (const role of rolesById.values()) {
      if (roleMatchesEmail(role, user)) {
        allowedRoleIds.add(String(role._id));
      }
    }
  }
  // The transaction already read these rows to identify protected rules.
  // Selecting the allowed roles preserves the same union without re-reading
  // every role's permissions through another index query.
  const rules = protectedRules.filter(permission => allowedRoleIds.has(String(permission.roleId)));

  return (slug: string, doc: Pick<DocumentMetadata, "sensitive" | "tags" | "sensitiveInclude"> | null) => {
    if (!doc) return false;
    if (doc.sensitive !== true) return true;
    const documentTags = doc.tags ?? [];
    const documentSensitiveInclude = doc.sensitiveInclude ?? [];
    return protectedRules.some(rule => ruleMatchesSlug(rule, slug, documentTags, documentSensitiveInclude)) &&
      rules.some(rule => ruleMatchesSlug(rule, slug, documentTags, documentSensitiveInclude));
  };
}

/** Batched variant of canUserAccessSlug: resolves grants once, then performs
 * one indexed document lookup per supplied slug. */
export const filterAccessibleSlugs = query({
  args: {
    userId: v.id("users"),
    slugs: v.array(v.string()),
    siteSlug: v.optional(v.string()),
  },
  handler: async (ctx, { userId, slugs, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const canRead = await createDocumentAccessCheck(ctx, site, userId);
    const results: { slug: string; allowed: boolean; hasDocument: boolean }[] = [];
    for (const slug of slugs) {
      const doc = await findDocumentBySlug(ctx, site, slug);
      results.push({ slug, allowed: canRead(slug, doc), hasDocument: doc !== null });
    }
    return results;
  },
});


/** Read the sensitive index and evaluate its documents in one transaction.
 * Session identities need only allowed slugs, so bodies stay in the backend
 * and are not fetched a second time by separate per-slug access queries. */
export const listAllowedSensitivePage = query({
  args: {
    userId: v.id("users"),
    siteSlug: v.optional(v.string()),
    cursor: v.union(v.string(), v.null()),
    numItems: v.number(),
  },
  handler: async (ctx, { userId, siteSlug, cursor, numItems }) => {
    const site = await requireSite(ctx, siteSlug);
    if (!site.siteId) return { slugs: [], isDone: true, continueCursor: null };
    // Before the documentMeta backfill this reads stored bodies. Leave room for
    // permission queries under Convex's 16 MiB transaction read budget.
    const [result, canRead] = await Promise.all([
      paginateDocumentMetadata(ctx, { ...site, siteId: site.siteId }, "by_site_sensitive_slug",
        q => q.eq("siteId", site.siteId!).eq("sensitive", true),
        { cursor, numItems, maximumBytesRead: 4 * 1024 * 1024 }),
      createDocumentAccessCheck(ctx, site, userId),
    ]);
    return {
      slugs: result.page.filter(doc => rowBelongsToSite(doc, site) && !doc.deletedAt && doc.sensitive === true && canRead(doc.slug, doc)).map(doc => doc.slug),
      isDone: result.isDone,
      continueCursor: result.continueCursor,
    };
  },
});

// Service-authenticated, indexed private overlay. The caller cannot turn an
// arbitrary user id into access: the same grant evaluator serves all readers.
export const listAllowedSensitiveManifestPage = query({
  args: { userId: v.id("users"), siteSlug: v.optional(v.string()), cursor: v.union(v.string(), v.null()), numItems: v.number() },
  handler: async (ctx, { userId, siteSlug, cursor, numItems }) => {
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 500) throw new Error("Invalid metadata page size");
    const site = await requireSite(ctx, siteSlug);
    if (!site.siteId) return { page: [], isDone: true, continueCursor: null };
    // Before the documentMeta backfill this reads stored bodies. Leave room for
    // permission queries under Convex's 16 MiB transaction read budget.
    const [result, canRead] = await Promise.all([
      paginateDocumentMetadata(ctx, { ...site, siteId: site.siteId }, "by_site_sensitive_slug",
        q => q.eq("siteId", site.siteId!).eq("sensitive", true),
        { cursor, numItems, maximumBytesRead: 4 * 1024 * 1024 }),
      createDocumentAccessCheck(ctx, site, userId),
    ]);
    return {
      page: allowedManifestRows(result.page, site, canRead),
      isDone: result.isDone, continueCursor: result.continueCursor,
    };
  },
});

function allowedManifestRows(rows: DocumentMetadata[], site: SiteCtx, canRead: Awaited<ReturnType<typeof createDocumentAccessCheck>>) {
  return rows.filter(doc => rowBelongsToSite(doc, site) && !doc.deletedAt && canRead(doc.slug, doc))
    .map(doc => ({ slug: doc.slug, title: doc.title, tags: doc.tags, description: doc.description ?? null,
      contentHash: doc.contentHash ?? null, sensitive: true as const, size: doc.size }));
}

const OVERLAY_ASSET_PAGE_SIZE = 500;
/** Rows whose owner checks run concurrently in one overlay call. */
const OVERLAY_LOOKUP_BATCH = 128;

type OverlayAssetPage = { page: string[]; hashes: Array<string | null>; isDone: boolean; continueCursor: string | null };

/** Rows one overlay call read, by outcome. Telemetry only: counts, never paths. */
type OverlayScan = { read: number; deleted: number; denied: number; kept: number };
const emptyScan = (): OverlayScan => ({ read: 0, deleted: 0, denied: 0, kept: 0 });

/**
 * Everything a signed-in manifest needs beyond the public snapshot, read in
 * one transaction with the revision fence that proves it is consistent:
 * the user's allowed sensitive pages, every PDF asset path the user may see
 * (public and sensitive, in index order, so the result equals the old
 * listPdfAssetVisibilityPage + filterAccessibleSlugs chain), and the fence.
 *
 * Pass `pages`/`assets`/`files` as null to start that list, a cursor to
 * continue, or omit it when that list is done. Callers that page must see the
 * same fence on every call. `includeSnapshotUrl` returns the snapshot's
 * storage URL, which stays in the server process.
 *
 * `assetHashes` (parallel to `assets`) and the `files` list (non-PDF assets,
 * same rule, with `fileHashes`) are additive: app servers that predate them
 * neither pass `files` nor read the hashes.
 */
export const sessionManifestOverlay = query({
  args: {
    userId: v.id("users"),
    siteSlug: v.optional(v.string()),
    pages: v.optional(v.union(v.string(), v.null())),
    assets: v.optional(v.union(v.string(), v.null())),
    files: v.optional(v.union(v.string(), v.null())),
    numItems: v.number(),
    includeSnapshotUrl: v.optional(v.boolean()),
  },
  handler: async (ctx, { userId, siteSlug, pages, assets, files, numItems, includeSnapshotUrl }) => {
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 500) throw new Error("Invalid metadata page size");
    const site = await requireSite(ctx, siteSlug);
    if (!site.siteId || !site.site) return null;
    const scoped = { ...site, siteId: site.siteId };
    const fence = manifestFence(site.site);
    const canRead = await createDocumentAccessCheck(ctx, site, userId);
    let pageResult: { page: ReturnType<typeof allowedManifestRows>; isDone: boolean; continueCursor: string | null } = { page: [], isDone: true, continueCursor: null };
    let pageScan = emptyScan();
    const sensitivePages = async () => {
      if (pages === undefined) return;
      const result = await paginateDocumentMetadata(ctx, scoped, "by_site_sensitive_slug",
        q => q.eq("siteId", site.siteId!).eq("sensitive", true),
        { cursor: pages, numItems, maximumBytesRead: 4 * 1024 * 1024 });
      pageResult = { page: allowedManifestRows(result.page, site, canRead), isDone: result.isDone, continueCursor: result.continueCursor };
      pageScan = { read: result.page.length, deleted: result.page.filter(doc => doc.deletedAt).length, denied: 0, kept: pageResult.page.length };
      pageScan.denied = pageScan.read - pageScan.deleted - pageScan.kept;
    };
    // Files are many (~18k on a real site) and almost all public, so only the
    // sensitive ones page here, by index: `sensitive: true`, then legacy rows
    // without the flag. Cursor: [group, path, _creationTime].
    const scan = { pages: emptyScan(), assets: { ...emptyScan(), lookups: 0 }, files: { ...emptyScan(), lookups: 0 } };
    // One read per distinct slug per call, whether it is an owner, a sibling
    // or both: the sibling lookup and the owner check share this memo.
    const documents = new Map<string, Promise<DocumentMetadata | null>>();
    const lookup = (slug: string, list: "assets" | "files") => {
      let doc = documents.get(slug);
      if (!doc) {
        scan[list].lookups++;
        doc = findDocumentBySlug(ctx, site, slug);
        documents.set(slug, doc);
      }
      return doc;
    };
    // Same rule as the manifest's asset filter: the owners plus the sibling
    // document if it exists; every owner must exist and be readable.
    const readableSensitive = async (row: { path: string; ownerSlugs?: string[] }, list: "assets" | "files") => {
      const siblingSlug = assetPathToSiblingSlug(row.path);
      const ownerSlugs = [...new Set(row.ownerSlugs ?? [])];
      const [sibling, ...owned] = await Promise.all([siblingSlug, ...ownerSlugs].map(slug => lookup(slug, list)));
      const owners = ownerSlugs.map((slug, i) => ({ slug, doc: owned[i] }));
      if (sibling && !ownerSlugs.includes(sibling.slug)) owners.push({ slug: sibling.slug, doc: sibling });
      if (owners.length === 0) return false;
      return owners.every(({ slug, doc }) => doc !== null && canRead(slug, doc));
    };
    const live = (row: { siteId?: Id<"sites">; deletedAt?: number }) => rowBelongsToSite(row, site) && !row.deletedAt;
    // Each lookup is a round trip; awaiting rows one by one made a cold call
    // pay one per row in sequence. Check a page's rows concurrently instead,
    // a bounded batch at a time, and keep index order for the results.
    const readableRows = async <Row extends { path: string; ownerSlugs?: string[] }>(rows: Row[], list: "assets" | "files", needsCheck: (row: Row) => boolean) => {
      const verdicts: boolean[] = [];
      for (let start = 0; start < rows.length; start += OVERLAY_LOOKUP_BATCH) {
        verdicts.push(...await Promise.all(rows.slice(start, start + OVERLAY_LOOKUP_BATCH)
          .map(row => needsCheck(row) ? readableSensitive(row, list) : true)));
      }
      return verdicts;
    };
    const visibleSensitiveFiles = async (cursor: string | null): Promise<OverlayAssetPage> => {
      const groups = [true, undefined] as const;
      const after = cursor === null ? null : JSON.parse(cursor) as [number, string, number];
      const page: string[] = [];
      const hashes: Array<string | null> = [];
      let budget = OVERLAY_ASSET_PAGE_SIZE;
      for (let group = after?.[0] ?? 0; group < groups.length; group++) {
        const from = after && after[0] === group ? after : null;
        const rows = await ctx.db.query("fileAssets")
          .withIndex("by_site_sensitive_live_path", q => {
            const base = q.eq("siteId", site.siteId!).eq("sensitive", groups[group]).eq("deletedAt", undefined);
            return from ? base.gte("path", from[1]) : base;
          })
          .filter(q => from ? q.or(q.gt(q.field("path"), from[1]), q.gt(q.field("_creationTime"), from[2])) : true)
          .take(budget + 1);
        const last = rows.length > budget ? rows[budget - 1] : null;
        const candidates = rows.slice(0, budget);
        const verdicts = await readableRows(candidates, "files", live);
        for (const [i, row] of candidates.entries()) {
          scan.files.read++;
          if (!live(row)) { scan.files.deleted++; continue; }
          if (!verdicts[i]) { scan.files.denied++; continue; }
          scan.files.kept++;
          page.push(row.path);
          hashes.push(row.contentHash ?? null);
        }
        if (last) return { page, hashes, isDone: false, continueCursor: JSON.stringify([group, last.path, last._creationTime]) };
        budget -= rows.length;
        if (budget <= 0 && group + 1 < groups.length) {
          return { page, hashes, isDone: false, continueCursor: JSON.stringify([group + 1, "", 0]) };
        }
      }
      return { page, hashes, isDone: true, continueCursor: null };
    };
    const visibleAssets = async (table: "pdfAssets", cursor: string | null): Promise<OverlayAssetPage> => {
      // Convex allows one paginate() per function, so assets page by key:
      // the cursor is the last row's [path, _creationTime], the index order.
      const after = cursor === null ? null : JSON.parse(cursor) as [string, number];
      const rows = await ctx.db.query(table)
        .withIndex("by_site_live_path", q => {
          const live = q.eq("siteId", site.siteId!).eq("deletedAt", undefined);
          return after ? live.gte("path", after[0]) : live;
        })
        .filter(q => after ? q.or(q.gt(q.field("path"), after[0]), q.gt(q.field("_creationTime"), after[1])) : true)
        .take(OVERLAY_ASSET_PAGE_SIZE + 1);
      const last = rows.length > OVERLAY_ASSET_PAGE_SIZE ? rows[OVERLAY_ASSET_PAGE_SIZE - 1] : null;
      const page: string[] = [];
      const hashes: Array<string | null> = [];
      const candidates = rows.slice(0, OVERLAY_ASSET_PAGE_SIZE);
      const sensitive = (row: Doc<"pdfAssets">) => !hasCompleteAssetVisibility(row) || row.sensitive === true;
      const verdicts = await readableRows(candidates, "assets", row => live(row) && sensitive(row));
      for (const [i, row] of candidates.entries()) {
        scan.assets.read++;
        if (!live(row)) { scan.assets.deleted++; continue; }
        if (!verdicts[i]) { scan.assets.denied++; continue; }
        scan.assets.kept++;
        page.push(row.path);
        hashes.push(row.contentHash ?? null);
      }
      return { page, hashes, isDone: last === null, continueCursor: last ? JSON.stringify([last.path, last._creationTime]) : null };
    };
    const none: OverlayAssetPage = { page: [], hashes: [], isDone: true, continueCursor: null };
    // Format 3 (W1): `snapshotUrl` carries the installed root's hash (the
    // fence's snapshotHash); the server loads the root and chunks itself.
    const rootFormat = manifestFormat(site.site) === 3;
    const snapshotFile = !rootFormat && includeSnapshotUrl && fence.snapshotHash ? site.site.manifestSnapshot : undefined;
    // The lists are independent reads (they share only the lookup memo), so
    // their round trips overlap instead of queueing.
    const [, assetResult, fileResult, snapshot] = await Promise.all([
      sensitivePages(),
      assets !== undefined ? visibleAssets("pdfAssets", assets) : none,
      files !== undefined ? visibleSensitiveFiles(files) : none,
      snapshotFile ? ctx.storage.getUrl(snapshotFile.storageId) : null,
    ]);
    return {
      fence,
      snapshotUrl: rootFormat ? (includeSnapshotUrl ? fence.snapshotHash : null) : snapshot,
      // Additive: older app servers ignore it.
      scan: { ...scan, pages: pageScan },
      pages: pageResult.page,
      pagesDone: pageResult.isDone,
      pagesCursor: pageResult.isDone ? null : pageResult.continueCursor,
      assets: assetResult.page,
      assetHashes: assetResult.hashes,
      assetsDone: assetResult.isDone,
      assetsCursor: assetResult.isDone ? null : assetResult.continueCursor,
      ...(files !== undefined ? {
        files: fileResult.page,
        fileHashes: fileResult.hashes,
        filesDone: fileResult.isDone,
        filesCursor: fileResult.isDone ? null : fileResult.continueCursor,
      } : {}),
    };
  },
});
