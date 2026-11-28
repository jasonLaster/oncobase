import { v } from "convex/values";
import { mutation, query } from "./lib/serviceFunctions";
import { requireSite, rowBelongsToSite, type SiteCtx } from "./lib/site";
import { internalMutation, type MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { bumpAccessRevision } from "./lib/accessRevision";

export const getByEmailForAuth = query({
  args: { email: v.string(), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { email, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const siteId = site.siteId;
    if (siteId) {
      const scoped = await ctx.db
        .query("users")
        .withIndex("by_site_email", (q) => q.eq("siteId", siteId).eq("email", email))
        .first();
      if (scoped) return scoped;
    }
    const legacy = await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first();
    if (legacy && rowBelongsToSite(legacy, site)) return legacy;
    return null;
  },
});

export const create = mutation({
  args: {
    email: v.string(),
    name: v.optional(v.string()),
    passwordHash: v.string(),
    passwordSalt: v.string(),
    siteSlug: v.optional(v.string()),
  },
  handler: async (ctx, { email, name, passwordHash, passwordSalt, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const siteId = site.siteId;
    const existing = siteId
      ? await ctx.db
          .query("users")
          .withIndex("by_site_email", (q) => q.eq("siteId", siteId).eq("email", email))
          .first()
      : await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", email))
          .first();
    if (existing && rowBelongsToSite(existing, site)) {
      throw new Error("An account with that email already exists");
    }
    const now = Date.now();
    const userId = await ctx.db.insert("users", {
      ...(siteId ? { siteId } : {}),
      email,
      name,
      passwordHash,
      passwordSalt,
      createdAt: now,
      updatedAt: now,
    });
    // Membership changed. No existing token names this user, but keep every
    // membership change on the same fence rather than reason about patterns.
    await bumpAccessRevision(ctx, siteId);
    return userId;
  },
});

async function revokeUserSessions(ctx: MutationCtx, site: SiteCtx, userId: Id<"users">) {
  const sessions = await ctx.db
    .query("userSessions")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .collect();
  let revoked = 0;
  for (const session of sessions) {
    if (rowBelongsToSite(session, site)) {
      await ctx.db.delete(session._id);
      revoked += 1;
    }
  }
  return revoked;
}

/** Resolve a Google subject or first link an existing account by email. */
export const signInWithGoogle = mutation({
  args: {
    googleSubject: v.string(),
    email: v.string(),
    authoritativeEmail: v.boolean(),
    name: v.optional(v.string()),
    allowCreate: v.boolean(),
    linkUserId: v.optional(v.id("users")),
    siteSlug: v.optional(v.string()),
  },
  handler: async (ctx, { googleSubject, email, authoritativeEmail, name, allowCreate, linkUserId, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const siteId = site.siteId;
    if (!siteId) throw new Error("Google sign-in requires a registered site");
    const normalizedEmail = email.trim().toLowerCase();
    const now = Date.now();
    const emailVerifiedAt = authoritativeEmail ? now : undefined;

    const linked = await ctx.db
      .query("users")
      .withIndex("by_site_google", (q) => q.eq("siteId", siteId).eq("googleSubject", googleSubject))
      .first();
    if (linked) {
      if (linkUserId && linked._id !== linkUserId) return { error: "account_conflict" } as const;
      const emailChanged = linked.email !== normalizedEmail;
      if (emailChanged) {
        const taken = await ctx.db
          .query("users")
          .withIndex("by_site_email", (q) => q.eq("siteId", siteId).eq("email", normalizedEmail))
          .first();
        if (taken) return { error: "account_conflict" } as const;
      }
      if (emailChanged || Boolean(linked.emailVerifiedAt) !== authoritativeEmail) {
        await ctx.db.patch(linked._id, { email: normalizedEmail, emailVerifiedAt, updatedAt: now });
        await bumpAccessRevision(ctx, siteId);
      }
      return { userId: linked._id };
    }

    const byEmail = await ctx.db
      .query("users")
      .withIndex("by_site_email", (q) => q.eq("siteId", siteId).eq("email", normalizedEmail))
      .first();
    if (linkUserId && byEmail?._id !== linkUserId) return { error: "link_email_mismatch" } as const;
    if (byEmail) {
      if (byEmail.googleSubject) return { error: "account_conflict" } as const;
      if (!linkUserId && !authoritativeEmail) return { error: "link_required" } as const;
      // An automatic link proves control of the email but cannot establish
      // who chose the previous password. Retire those credentials atomically.
      const automatic = !linkUserId;
      await ctx.db.patch(byEmail._id, {
        googleSubject,
        emailVerifiedAt,
        ...(automatic ? { passwordHash: undefined, passwordSalt: undefined } : {}),
        ...(byEmail.name ? {} : name ? { name } : {}),
        updatedAt: now,
      });
      if (automatic) await revokeUserSessions(ctx, site, byEmail._id);
      await bumpAccessRevision(ctx, siteId);
      return { userId: byEmail._id };
    }

    if (!allowCreate) return { error: "gate_required" } as const;
    const userId = await ctx.db.insert("users", {
      siteId,
      email: normalizedEmail,
      name,
      googleSubject,
      emailVerifiedAt,
      createdAt: now,
      updatedAt: now,
    });
    await bumpAccessRevision(ctx, siteId);
    return { userId };
  },
});

// Operator-only (scripts/admin/reset-user-password.ts via `convex run`).
export const resetPassword = internalMutation({
  args: {
    email: v.string(),
    passwordHash: v.string(),
    passwordSalt: v.string(),
    siteSlug: v.optional(v.string()),
    revokeSessions: v.optional(v.boolean()),
  },
  handler: async (ctx, { email, passwordHash, passwordSalt, siteSlug, revokeSessions }) => {
    const normalizedEmail = email.trim().toLowerCase();
    const site = await requireSite(ctx, siteSlug);
    const siteId = site.siteId;
    const user = siteId
      ? await ctx.db
          .query("users")
          .withIndex("by_site_email", (q) => q.eq("siteId", siteId).eq("email", normalizedEmail))
          .first()
      : await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", normalizedEmail))
          .first();

    if (!user || !rowBelongsToSite(user, site)) {
      throw new Error(`No user found for ${normalizedEmail}`);
    }

    await ctx.db.patch(user._id, {
      passwordHash,
      passwordSalt,
      updatedAt: Date.now(),
    });

    const revokedSessions = (revokeSessions ?? true) ? await revokeUserSessions(ctx, site, user._id) : 0;

    return {
      userId: user._id,
      email: normalizedEmail,
      revokedSessions,
    };
  },
});

export const createSession = mutation({
  args: {
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
    passwordUserUpdatedAt: v.optional(v.number()),
    siteSlug: v.optional(v.string()),
  },
  handler: async (ctx, { userId, tokenHash, expiresAt, passwordUserUpdatedAt, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    // Reject session creation for a user on a different site.
    const user = await ctx.db.get(userId);
    if (!user || !rowBelongsToSite(user, site)) {
      throw new Error("user does not belong to this site");
    }
    // A password check in flight can race a Google link or password reset.
    if (passwordUserUpdatedAt !== undefined &&
        (!user.passwordHash || user.updatedAt !== passwordUserUpdatedAt)) {
      return null;
    }
    const now = Date.now();
    return await ctx.db.insert("userSessions", {
      ...(site.siteId ? { siteId: site.siteId } : {}),
      userId,
      tokenHash,
      createdAt: now,
      expiresAt,
    });
  },
});

export const getSessionUser = query({
  args: { tokenHash: v.string(), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { tokenHash, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const siteId = site.siteId;
    const session = siteId
      ? await ctx.db
          .query("userSessions")
          .withIndex("by_site_token", (q) => q.eq("siteId", siteId).eq("tokenHash", tokenHash))
          .first()
      : await ctx.db
          .query("userSessions")
          .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
          .first();

    if (!session || !rowBelongsToSite(session, site)) return null;
    if (session.expiresAt <= Date.now()) return null;

    const user = await ctx.db.get(session.userId);
    if (!user || !rowBelongsToSite(user, site)) return null;

    return {
      _id: user._id,
      email: user.email,
      googleLinked: Boolean(user.googleSubject),
      name: user.name ?? null,
      createdAt: user.createdAt,
    };
  },
});

export const getUsersByIds = query({
  args: { ids: v.array(v.id("users")), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { ids, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const results: Array<{ id: string; name: string | null; email: string }> = [];
    for (const id of ids) {
      try {
        const user = await ctx.db.get(id);
        if (user && rowBelongsToSite(user, site)) {
          results.push({ id, name: user.name ?? null, email: user.email });
        }
      } catch {
        // Skip invalid IDs
      }
    }
    return results;
  },
});

export const deleteSession = mutation({
  args: { tokenHash: v.string(), siteSlug: v.optional(v.string()) },
  handler: async (ctx, { tokenHash, siteSlug }) => {
    const site = await requireSite(ctx, siteSlug);
    const siteId = site.siteId;
    const session = siteId
      ? await ctx.db
          .query("userSessions")
          .withIndex("by_site_token", (q) => q.eq("siteId", siteId).eq("tokenHash", tokenHash))
          .first()
      : await ctx.db
          .query("userSessions")
          .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
          .first();

    if (!session || !rowBelongsToSite(session, site)) return { deleted: false };

    await ctx.db.delete(session._id);
    return { deleted: true };
  },
});
