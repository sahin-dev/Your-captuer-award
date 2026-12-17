// One-off repair: give every Photographer of the Year contest the submission
// limit its policy promises (8).
//
// A POTY contest saved while the admin had the "Submission limit" rule turned
// off has no SUBMISSION_LIMIT rule. Its maxUpload is 8, so the website lets a
// user pick 8 photos, but uploads fall back to the default limit (4) and fail
// with "Maximum upload limit exceeded". contestTypePolicy now always stores
// the rule; this fixes contests saved before that.
//
// Dry run by default. Run with --apply to write. Running it again changes
// nothing once every contest is fixed.
//
//   npx ts-node --transpile-only src/scripts/fixPotySubmissionLimit.ts [--apply]
//   node dist/scripts/fixPotySubmissionLimit.js [--apply]                # after a build
import config from "../config";
import prisma from "../shared/prisma";
import { connectRedis, disconnectRedis } from "../shared/redis";
import { contestCache } from "../app/modules/Contest/contest.cache";
import { contestRuleDefinitions } from "../app/modules/Contest/ContestRules/contestRule.definitions";
import { policyFor } from "../app/modules/Contest/contestTypePolicy";

const KEY = "SUBMISSION_LIMIT";

const main = async () => {
  const apply = process.argv.includes("--apply");
  console.log(`Database: ${String(config.db).replace(/\/\/[^@]*@/, "//***@")}`);
  console.log(apply ? "Mode: APPLY (writes changes)" : "Mode: dry run (no changes). Pass --apply to write.");
  await connectRedis();

  const limit = policyFor({ isPhotographyOfYear: true }).getSubmissionLimit([]);
  const contests = await prisma.contest.findMany({
    where: { isPhotographyOfYear: true },
    select: { id: true, title: true, status: true, maxUpload: true },
  });
  console.log(`Photographer of the Year contests: ${contests.length}. Limit: ${limit}.`);

  let toFix = 0;
  for (const contest of contests) {
    const rules = await prisma.contestRuleConfig.findMany({ where: { contestId: contest.id, key: KEY } });
    const correct = rules.length === 1 && rules[0].enabled && rules[0].value === limit;
    if (correct && contest.maxUpload === limit) {
      continue;
    }

    toFix += 1;
    const current = rules.length === 0
      ? "no rule (uploads limited to the default)"
      : rules.map((rule) => `${rule.enabled ? "" : "disabled "}${JSON.stringify(rule.value)}`).join(", ");
    console.log(`  ${contest.id} "${contest.title}" (${contest.status}): rule ${current}, maxUpload ${contest.maxUpload}`);

    if (apply) {
      await prisma.$transaction([
        prisma.contestRuleConfig.deleteMany({ where: { contestId: contest.id, key: KEY } }),
        prisma.contestRuleConfig.create({
          data: { contestId: contest.id, key: KEY, value: limit, enabled: true, order: contestRuleDefinitions.SUBMISSION_LIMIT.order },
        }),
        prisma.contest.update({ where: { id: contest.id }, data: { maxUpload: limit } }),
      ]);
      await contestCache.invalidateContest(contest.id);
    }
  }

  console.log(`${apply ? "Fixed" : "Would fix"} ${toFix} contest(s).`);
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
