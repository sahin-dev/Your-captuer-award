import httpStatus from "http-status";
import ApiError from "../../../errors/ApiError";
import { UserRole } from "../../../prismaClient";
import { cache } from "../../../shared/cache";
import prisma from "../../../shared/prisma";

// A blocked account is hidden from everyone but itself and admins: its profile,
// photos, follows, comments and team membership. Contest exclusion is separate
// (ContestParticipant.status, see userBlock.service).
//
// Lists filter on the ids of blocked users. There are few of them, and
// User.isBlocked has no index, so the ids are cached (Redis, shared by every
// process) and kept for a few seconds in this process too.

const BLOCKED_IDS_KEY = "users:blocked-ids";
const BLOCKED_IDS_TTL_SECONDS = 5 * 60;
const LOCAL_TTL_MS = 10 * 1000;

let local: { ids: string[]; loadedAt: number } | null = null;

export const getBlockedUserIds = async (): Promise<string[]> => {
  if (local && Date.now() - local.loadedAt <= LOCAL_TTL_MS) {
    return local.ids;
  }

  const ids = await cache.getOrSet(
    BLOCKED_IDS_KEY,
    BLOCKED_IDS_TTL_SECONDS,
    async () =>
      (await prisma.user.findMany({ where: { isBlocked: true }, select: { id: true } })).map((user) => user.id),
    { label: "blocked-user-ids", scope: "user", part: "blocked-ids" },
  );
  local = { ids: ids ?? [], loadedAt: Date.now() };
  return local.ids;
};

// Call after a block or unblock is written. Other processes catch up within
// LOCAL_TTL_MS.
export const invalidateBlockedUserIds = async () => {
  local = null;
  await cache.del(BLOCKED_IDS_KEY, { label: "blocked-user-ids", scope: "user", part: "blocked-ids" });
};

type Viewer = { id?: string; role?: string } | undefined | null;

// The user themselves and admins still see a blocked account.
const seesEverything = (userId: string, viewer: Viewer) =>
  Boolean(viewer && (viewer.id === userId || viewer.role === UserRole.ADMIN));

export const isUserHidden = async (userId: string, viewer?: Viewer) => {
  if (seesEverything(userId, viewer)) {
    return false;
  }
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isBlocked: true } });
  return user?.isBlocked === true;
};

// For endpoints about one user: a blocked user is answered like a missing one.
export const assertUserVisible = async (userId: string, viewer?: Viewer) => {
  if (await isUserHidden(userId, viewer)) {
    throw new ApiError(httpStatus.NOT_FOUND, "User not found");
  }
};
