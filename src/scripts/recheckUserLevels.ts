// One-off re-check of every user's level after LEVEL_RULES changed
// (Apprentice, vote power 1, for every account; Student at 500 received /
// 25 promoted votes + 5 TALENTED badges; Trained at 1000 / 75 + 10 SUPREME).
//
// Levels are otherwise checked only when a user receives a vote, places in a
// finalized contest or opens their progress, so without this run users who
// already meet the new rules keep their old level until one of those happens.
//
// Saves through levelService.persistUserLevel, so it never moves a user down.
// It does set each user's vote power to their level's power (the level number:
// Apprentice 1, Student 2 ... Pro 9), which lowers the power of users already
// at a level (e.g. Student 4 -> 2, Pro 18 -> 9).
// The level-up notification is sent only to users who reach Student or above;
// the Apprentice every account now gets is not announced.
//
// Votes cast before the run keep the power they were cast with; only votes
// cast afterwards use the new power.
//
// Stats are loaded for a page of users at once (the same numbers
// levelService.getReceivedVoteStats / getBadgeCounts give for one user), and
// changes are written a few at a time. Safe to stop and run again: a user
// already at the right level and power is skipped.
//
// Dry run by default. Run with --apply to write.
//
//   npx ts-node --transpile-only src/scripts/recheckUserLevels.ts            # dry run
//   npx ts-node --transpile-only src/scripts/recheckUserLevels.ts --apply    # write
//   node dist/scripts/recheckUserLevels.js [--apply]                         # after a build
import config from "../config";
import prisma from "../shared/prisma";
import { VoteType } from "../prismaClient";
import { levelService } from "../app/modules/Level/level.service";
import { LEVEL_BADGE_TYPES, LEVEL_RULES, LevelRule, STARTING_LEVEL } from "../app/modules/Level/level.config";
import { notificationOrchestrator } from "../app/modules/Notification/notificationOrchestrator";

const PAGE = Number(process.env.RECHECK_PAGE) || 500;
const ID_CHUNK = 1000;
const WRITE_CONCURRENCY = Number(process.env.RECHECK_CONCURRENCY) || 10;
const NO_LEVEL = -1;

type Stats = { receivedVotes: number; promotedVotes: number; badgeCounts: Record<string, number> };
type Change = { userId: string; earned: LevelRule | null; toLevel: number; receivedVotes: number };

const chunk = <T>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

// Received votes (summed by power), promoted votes and level badge counts for
// every user in the page, in a handful of queries.
const loadStats = async (userIds: string[]) => {
  const stats = new Map<string, Stats>(
    userIds.map((userId) => [
      userId,
      {
        receivedVotes: 0,
        promotedVotes: 0,
        badgeCounts: Object.fromEntries(LEVEL_BADGE_TYPES.map((category) => [category, 0])),
      },
    ])
  );

  const participants = await prisma.contestParticipant.findMany({
    where: { userId: { in: userIds } },
    select: { id: true, userId: true },
  });
  const userByParticipant = new Map(participants.map((participant) => [participant.id, participant.userId]));
  const participantIds = participants.map((participant) => participant.id);

  const userBySlot = new Map<string, string>();
  for (const ids of chunk(participantIds, ID_CHUNK)) {
    const slots = await prisma.contestPhoto.findMany({
      where: { participantId: { in: ids } },
      select: { id: true, participantId: true },
    });
    slots.forEach((slot) => {
      const userId = userByParticipant.get(slot.participantId);
      if (userId) {
        userBySlot.set(slot.id, userId);
      }
    });
  }

  for (const ids of chunk([...userBySlot.keys()], ID_CHUNK)) {
    const groups = await prisma.vote.groupBy({
      by: ["contestPhotoId", "type"],
      where: { contestPhotoId: { in: ids } },
      _sum: { power: true },
    });
    groups.forEach((group) => {
      const userStats = stats.get(userBySlot.get(group.contestPhotoId) ?? "");
      const power = group._sum.power ?? 0;
      if (userStats) {
        userStats.receivedVotes += power;
        if (group.type === VoteType.Promoted) {
          userStats.promotedVotes += power;
        }
      }
    });
  }

  for (const ids of chunk(participantIds, ID_CHUNK)) {
    const groups = await prisma.contestAchievement.groupBy({
      by: ["participantId", "category"],
      where: { participantId: { in: ids }, category: { in: LEVEL_BADGE_TYPES } },
      _count: { _all: true },
    });
    groups.forEach((group) => {
      const userStats = stats.get(userByParticipant.get(group.participantId ?? "") ?? "");
      if (userStats) {
        userStats.badgeCounts[group.category] = (userStats.badgeCounts[group.category] ?? 0) + group._count._all;
      }
    });
  }

  return stats;
};

const applyChange = async (change: Change) => {
  const result = await levelService.persistUserLevel(change.userId, change.earned);
  if (result.leveledUp && result.order > STARTING_LEVEL.order) {
    await notificationOrchestrator.notifyLevelUp(change.userId, change.userId, String(result.name), change.receivedVotes);
  }
};

const main = async () => {
  const apply = process.argv.includes("--apply");
  console.log(`Database: ${String(config.db).replace(/\/\/[^@]*@/, "//***@")}`);
  console.log(apply ? "Mode: APPLY (writes changes)" : "Mode: dry run (no changes). Pass --apply to write.");

  const total = await prisma.user.count();
  console.log(`Users to check: ${total}.`);

  const started = Date.now();
  const transitions = new Map<string, number>();
  let checked = 0;
  let changed = 0;
  let failed = 0;
  let cursor: string | undefined;

  for (;;) {
    const users = await prisma.user.findMany({
      select: { id: true, currentLevel: true, voting_power: true },
      orderBy: { id: "asc" },
      take: PAGE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (users.length === 0) {
      break;
    }
    cursor = users[users.length - 1].id;

    const stats = await loadStats(users.map((user) => user.id));
    const changes: Change[] = [];

    users.forEach((user) => {
      const userStats = stats.get(user.id)!;
      const earned = levelService.getEligibleLevel(userStats);
      const fromLevel = user.currentLevel ?? NO_LEVEL;
      const fromPower = user.voting_power ?? 1;
      const toLevel = Math.max(fromLevel, earned?.order ?? NO_LEVEL);
      const toRule = LEVEL_RULES.find((rule) => rule.order === toLevel);
      const toPower = toRule?.votePower ?? fromPower;
      if (toLevel === fromLevel && toPower === fromPower) {
        return;
      }

      const key =
        `level ${fromLevel} power ${fromPower} -> ` +
        `${toRule?.levelName ?? "NEW"} (level ${toLevel}, power ${toPower})`;
      transitions.set(key, (transitions.get(key) ?? 0) + 1);
      changes.push({ userId: user.id, earned, toLevel, receivedVotes: userStats.receivedVotes });
    });

    if (apply) {
      for (const batch of chunk(changes, WRITE_CONCURRENCY)) {
        const results = await Promise.allSettled(batch.map(applyChange));
        results.forEach((result, index) => {
          if (result.status === "rejected") {
            failed += 1;
            console.error(`User ${batch[index].userId}: ${(result.reason as Error)?.message ?? result.reason}`);
          }
        });
      }
    }

    checked += users.length;
    changed += changes.length;
    const seconds = Math.round((Date.now() - started) / 1000);
    console.log(`  ${checked}/${total} checked, ${changed} ${apply ? "changed" : "to change"}, ${seconds}s`);
  }

  console.log(
    `Users checked: ${checked}. ${apply ? "Changed" : "Would change"}: ${changed - failed}. Failed: ${failed}.`
  );
  [...transitions.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .forEach(([key, count]) => console.log(`  ${key}: ${count} user(s)`));
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
