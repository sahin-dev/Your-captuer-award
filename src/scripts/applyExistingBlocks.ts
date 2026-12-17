// One-off: apply the blocking rules to accounts that were blocked before
// blocking removed users from contests (userBlock.service).
//
// For every blocked user, their entries in contests that are still running
// (not FINALIZING, COMPLETED or CLOSED) become BLOCKED, so ranking, voting,
// team scores and awards skip them; cached lists that show them are cleared.
// Finished contests are not touched. Running it again changes nothing new.
//
// Dry run by default. Run with --apply to write.
//
//   npx ts-node --transpile-only src/scripts/applyExistingBlocks.ts [--apply]
//   node dist/scripts/applyExistingBlocks.js [--apply]                  # after a build
import config from "../config";
import prisma from "../shared/prisma";
import { connectRedis, disconnectRedis } from "../shared/redis";
import { ContestParticipantStatus } from "../prismaClient";
import { contestStatus } from "../app/modules/Contest/contestLifecycle";
import { userBlockService } from "../app/modules/User/userBlock.service";

const main = async () => {
  const apply = process.argv.includes("--apply");
  console.log(`Database: ${String(config.db).replace(/\/\/[^@]*@/, "//***@")}`);
  console.log(apply ? "Mode: APPLY (writes changes)" : "Mode: dry run (no changes). Pass --apply to write.");
  // So the cached rankings and lists the change touches are cleared too.
  await connectRedis();

  const blockedUsers = await prisma.user.findMany({ where: { isBlocked: true }, select: { id: true } });
  console.log(`Blocked users: ${blockedUsers.length}.`);

  let usersWithEntries = 0;
  let entries = 0;
  for (const user of blockedUsers) {
    const active = await prisma.contestParticipant.count({
      where: {
        userId: user.id,
        status: ContestParticipantStatus.ACTIVE,
        contest: { status: { notIn: contestStatus.frozenStatuses } },
      },
    });
    if (active === 0) {
      continue;
    }
    usersWithEntries += 1;
    entries += active;
    console.log(`  ${user.id}: ${active} running contest entr${active === 1 ? "y" : "ies"}`);
    if (apply) {
      await userBlockService.applyBlockChange(user.id, true);
    }
  }

  console.log(
    `${apply ? "Excluded" : "Would exclude"} ${entries} entr${entries === 1 ? "y" : "ies"} ` +
      `of ${usersWithEntries} blocked user(s) from running contests (set to BLOCKED; nothing is deleted).`,
  );
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectRedis().catch(() => undefined);
    await prisma.$disconnect();
  });
