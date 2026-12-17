import { ContestParticipantStatus } from "../../../prismaClient";
import prisma from "../../../shared/prisma";
import logger from "../../../shared/logger";
import { contestStatus } from "../Contest/contestLifecycle";
import { contestCache } from "../Contest/contest.cache";
import { contestRankingService } from "../Contest/ContestRanking/contestRanking.service";
import { profileCache } from "../Profile/profile.cache";
import { getIO, onlineUsers, userSockets } from "../../../helpers/websocketSetUp";
import { invalidateBlockedUserIds } from "./userVisibility";

// What blocking an account changes besides User.isBlocked (set by the caller):
//
// - Contests that are still running (not FINALIZING, COMPLETED or CLOSED):
//   the user's entries become BLOCKED, which ranking, the leaderboard, the
//   voting feed, voting, team match scores and finalization (so awards) all
//   skip. Unblocking makes them ACTIVE again. Finished contests keep their
//   results and awards.
// - Votes the user cast stay as they are.
// - Cached lists that show the user (follows, likes, team) are cleared, and
//   their open sockets are closed.

const participationsToChange = (userId: string, from: ContestParticipantStatus) =>
  prisma.contestParticipant.findMany({
    where: {
      userId,
      status: from,
      contest: { status: { notIn: contestStatus.frozenStatuses } },
    },
    select: { id: true, contestId: true },
  });

const setContestEntries = async (userId: string, blocked: boolean) => {
  const from = blocked ? ContestParticipantStatus.ACTIVE : ContestParticipantStatus.BLOCKED;
  const to = blocked ? ContestParticipantStatus.BLOCKED : ContestParticipantStatus.ACTIVE;
  const participations = await participationsToChange(userId, from);
  if (participations.length === 0) {
    return [];
  }

  await prisma.contestParticipant.updateMany({
    where: { id: { in: participations.map((participation) => participation.id) }, status: from },
    data: { status: to },
  });

  const contestIds = [...new Set(participations.map((participation) => participation.contestId))];
  contestIds.forEach((contestId) => contestRankingService.invalidateContestRanking(contestId));
  await Promise.all(contestIds.map((contestId) => contestCache.invalidateContest(contestId)));
  return contestIds;
};

// Everyone whose cached lists may show this user.
const relatedUserIds = async (userId: string) => {
  const [follows, likes, membership] = await Promise.all([
    prisma.follow.findMany({
      where: { OR: [{ followerId: userId }, { followingId: userId }] },
      select: { followerId: true, followingId: true },
    }),
    prisma.like.findMany({ where: { photo: { is: { userId } } }, select: { providerId: true } }),
    prisma.teamMember.findUnique({ where: { memberId: userId }, select: { teamId: true } }),
  ]);
  const teammates = membership
    ? await prisma.teamMember.findMany({ where: { teamId: membership.teamId }, select: { memberId: true } })
    : [];

  return [
    userId,
    ...follows.flatMap((follow) => [follow.followerId, follow.followingId]),
    ...likes.flatMap((like) => (like.providerId ? [like.providerId] : [])),
    ...teammates.map((teammate) => teammate.memberId),
  ];
};

const disconnectUserSockets = (userId: string) => {
  onlineUsers.delete(userId);
  userSockets.delete(userId);
  // Every socket of a user joins a room named after the user id.
  getIO()?.in(userId).disconnectSockets(true);
};

const applyBlockChange = async (userId: string, blocked: boolean) => {
  await invalidateBlockedUserIds();
  const contestIds = await setContestEntries(userId, blocked);
  await profileCache.invalidateUsers(await relatedUserIds(userId));
  if (blocked) {
    disconnectUserSockets(userId);
  }

  logger.info(
    { userId, blocked, contests: contestIds.length },
    blocked ? "User blocked: excluded from running contests" : "User unblocked: restored to running contests",
  );
  return { contestsChanged: contestIds.length };
};

export const userBlockService = {
  applyBlockChange,
};
