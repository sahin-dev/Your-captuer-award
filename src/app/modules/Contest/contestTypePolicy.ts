import { contestRuleService } from "./ContestRules/contestRules.service";
import { ContestRuleConfigInput } from "./ContestRules/contestRules.type";
import { prizeService } from "../Prize/prize.service";

// Everything that differs between a regular contest and Photographer of the
// Year (POTY). Other code asks policyFor(contest) instead of checking
// isPhotographyOfYear. To add a new contest type, add a new policy object here.

export type ContestType = "REGULAR" | "POTY";

type MoneySettings = {
  isMoneyContest?: boolean;
  minPrize?: number | null;
  maxPrize?: number | null;
  entryFeeCoins?: number;
};

type AwardInput = {
  prizeIds: string[];
  prizes: Parameters<typeof prizeService.resolveAwardRows>[1];
  useDefaults: boolean;
};

export type ContestTypePolicy = {
  type: ContestType;
  acceptsDirectVotes: boolean;
  // True when the contest ends without automatic awards, and an admin publishes
  // the results later.
  closesForJudging: boolean;
  // True when an admin may still edit (title, description, banner, categories,
  // end date) and archive the contest after it has started. Start date, entry
  // fee and rules stay locked once anyone could have joined under them.
  editableWhileRunning: boolean;
  // True when deleting the contest removes it and every related record for
  // good, at any stage. False keeps the soft delete limited to contests that
  // nobody has joined yet.
  purgeOnDelete: boolean;
  // True when people may register and submit entries while the contest is
  // still scheduled. Voting and scoring still only count from the start date.
  // contestLifecycle.acceptingEntriesWhere mirrors this flag in the database
  // filter; keep the two in sync.
  opensEntriesBeforeStart: boolean;
  requiresStripeEntry(contest: { entryFeeAmount: number }): boolean;
  applyRuleOverrides(rules: ContestRuleConfigInput[]): ContestRuleConfigInput[];
  getSubmissionLimit(rules: ContestRuleConfigInput[]): number;
  resolveAwards(input: AwardInput): ReturnType<typeof prizeService.resolveAwardRows> | Promise<never[]>;
  resolveLevelAwards<T>(levelAwards?: T[]): T[];
  applyMoneyRules<T extends MoneySettings>(settings: T): T;
};

const POTY_SUBMISSION_LIMIT = 8;

// A contest with a fee is paid through Stripe. A fee of 0 means anyone can join free.
const hasEntryFee = (contest: { entryFeeAmount: number }) => contest.entryFeeAmount > 0;

const regularPolicy: ContestTypePolicy = {
  type: "REGULAR",
  acceptsDirectVotes: true,
  closesForJudging: false,
  editableWhileRunning: false,
  purgeOnDelete: false,
  opensEntriesBeforeStart: false,
  requiresStripeEntry: hasEntryFee,
  applyRuleOverrides: (rules) => rules,
  getSubmissionLimit: (rules) => contestRuleService.getSubmissionLimitFromRules(rules),
  resolveAwards: ({ prizeIds, prizes, useDefaults }) => prizeService.resolveAwardRows(prizeIds, prizes, useDefaults),
  resolveLevelAwards: (levelAwards) => levelAwards ?? [],
  applyMoneyRules: (settings) => settings,
};

const potyPolicy: ContestTypePolicy = {
  type: "POTY",
  // POTY scores come from votes in regular contests.
  acceptsDirectVotes: false,
  closesForJudging: true,
  // POTY runs for a whole year, so it has to stay manageable while active.
  editableWhileRunning: true,
  // An admin can remove a POTY contest at any time, including after results.
  purgeOnDelete: true,
  // Registration opens as soon as the contest is scheduled. POTY scores only
  // count regular-contest votes cast between its start and end dates.
  opensEntriesBeforeStart: true,
  requiresStripeEntry: hasEntryFee,
  // The limit is always POTY_SUBMISSION_LIMIT, also when the admin left the
  // rule out: uploads fall back to the default limit (4) when a contest has no
  // SUBMISSION_LIMIT rule, while maxUpload (what the website allows) is 8.
  applyRuleOverrides: (rules) => [
    ...rules.filter((rule) => rule.key !== "SUBMISSION_LIMIT"),
    {
      ...rules.find((rule) => rule.key === "SUBMISSION_LIMIT"),
      key: "SUBMISSION_LIMIT",
      value: POTY_SUBMISSION_LIMIT,
      enabled: true,
    },
  ],
  getSubmissionLimit: () => POTY_SUBMISSION_LIMIT,
  resolveAwards: async () => [],
  resolveLevelAwards: () => [],
  applyMoneyRules: (settings) => ({ ...settings, isMoneyContest: false, minPrize: 0, maxPrize: 0, entryFeeCoins: 0 }),
};

export const policyFor = (contest: { isPhotographyOfYear?: boolean | null }) =>
  contest.isPhotographyOfYear ? potyPolicy : regularPolicy;
