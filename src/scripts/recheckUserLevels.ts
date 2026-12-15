// One-off re-check of every user's level after LEVEL_RULES changed
// (Apprentice, vote power 1, for every account; Student at 500 received /
// 25 promoted votes + 5 TALENTED badges; Trained at 1000 / 75 + 10 SUPREME).
//
// Levels are otherwise checked only when a user receives a vote, places in a
// finalized contest or opens their progress, so without this run users who
// already meet the new rules keep their old level until one of those happens.
//
// Uses levelService.evaluateAndUpdateUserLevel, so it never moves a user down.
// It does set each user's vote power to their level's power (the level number:
// Apprentice 1, Student 2 ... Pro 9), which lowers the power of users already
// at a level (e.g. Student 4 -> 2, Pro 18 -> 9).
// The level-up notification is sent only to users who reach Student or above;
// the Apprentice every account now gets is not announced.
//
// Votes cast before the run keep the power they were cast with; only votes
// cast afterwards use the new power.
//
// Dry run by default. Run with --apply to write.
//
//   npx ts-node --transpile-only src/scripts/recheckUserLevels.ts            # dry run
//   npx ts-node --transpile-only src/scripts/recheckUserLevels.ts --apply    # write
//   node dist/scripts/recheckUserLevels.js [--apply]                         # after a build
import config from "../config";
import prisma from "../shared/prisma";
import { levelService } from "../app/modules/Level/level.service";
import { LEVEL_RULES, STARTING_LEVEL } from "../app/modules/Level/level.config";

const PAGE = 500;
const NO_LEVEL = -1;

const main = async () => {
  const apply = process.argv.includes("--apply");
  console.log(`Database: ${String(config.db).replace(/\/\/[^@]*@/, "//***@")}`);
  console.log(apply ? "Mode: APPLY (writes changes)" : "Mode: dry run (no changes). Pass --apply to write.");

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

    for (const user of users) {
      checked += 1;
      try {
        const voteStats = await levelService.getReceivedVoteStats(user.id);
        const badgeCounts = await levelService.getBadgeCounts(user.id);
        const earned = levelService.getEligibleLevel({ ...voteStats, badgeCounts });
        const fromLevel = user.currentLevel ?? NO_LEVEL;
        const fromPower = user.voting_power ?? 1;
        const toLevel = Math.max(fromLevel, earned?.order ?? NO_LEVEL);
        const toRule = LEVEL_RULES.find((rule) => rule.order === toLevel);
        const toPower = toRule?.votePower ?? fromPower;
        if (toLevel === fromLevel && toPower === fromPower) {
          continue;
        }

        const key =
          `level ${fromLevel} power ${fromPower} -> ` +
          `${toRule?.levelName ?? "NEW"} (level ${toLevel}, power ${toPower})`;
        transitions.set(key, (transitions.get(key) ?? 0) + 1);
        changed += 1;

        if (apply) {
          await levelService.evaluateAndUpdateUserLevel(user.id, {
            notify: toLevel > STARTING_LEVEL.order,
          });
        }
      } catch (error) {
        failed += 1;
        console.error(`User ${user.id}: ${(error as Error).message}`);
      }
    }
    console.log(`  ...${checked} user(s) checked`);
  }

  console.log(`Users checked: ${checked}. ${apply ? "Changed" : "Would change"}: ${changed}. Failed: ${failed}.`);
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
