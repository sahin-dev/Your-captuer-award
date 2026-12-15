import { LevelName, PrizeType } from "../../../prismaClient";
import { prizeTypes } from "../Awards/award.definitions";

export type BadgeRequirement = {
    categories: PrizeType[];
    required: number;
    // Badges the progress row is shown as, when they differ from the counted
    // categories. Without it the row shows the counted categories.
    displayAs?: PrizeType[];
};

export type LevelRule = {
    order: number;
    levelName: LevelName;
    votePower: number;
    receivedVotes: number;
    promotedVotes: number;
    badges: BadgeRequirement[];
};

export const LEVEL_RULES: LevelRule[] = [
    {
        // Every account starts here: it has no requirements, and new accounts
        // are created at this level (see newUserLevelData).
        order: 1,
        levelName: LevelName.APPRENTICE,
        votePower: 1,
        receivedVotes: 0,
        promotedVotes: 0,
        badges: [],
    },
    {
        order: 2,
        levelName: LevelName.STUDENT,
        votePower: 2,
        receivedVotes: 500,
        promotedVotes: 25,
        badges: [{ categories: [prizeTypes.TALENTED], required: 5 }],
    },
    {
        order: 3,
        levelName: LevelName.TRAINED,
        votePower: 3,
        receivedVotes: 1000,
        promotedVotes: 75,
        badges: [{ categories: [prizeTypes.SUPREME], required: 10 }],
    },
    {
        order: 4,
        levelName: LevelName.TALENTED,
        votePower: 4,
        receivedVotes: 10000,
        promotedVotes: 1000,
        badges: [{ categories: [prizeTypes.SUPERIOR], required: 20 }],
    },
    {
        order: 5,
        levelName: LevelName.CONTENDER,
        votePower: 5,
        receivedVotes: 20000,
        promotedVotes: 1500,
        badges: [
            { categories: [PrizeType.TOP_100_PHOTO, PrizeType.TOP_100_PHOTOGRAPHER], required: 1 },
        ],
    },
    {
        order: 6,
        levelName: LevelName.VIRTUOSO,
        votePower: 6,
        receivedVotes: 75000,
        promotedVotes: 2500,
        badges: [
            { categories: [PrizeType.TOP_100_PHOTO, PrizeType.TOP_100_PHOTOGRAPHER], required: 3 },
            { categories: [PrizeType.TOP_50_PHOTO, PrizeType.TOP_50_PHOTOGRAPHER], required: 1 },
        ],
    },
    {
        order: 7,
        levelName: LevelName.LEADER,
        votePower: 7,
        receivedVotes: 150000,
        promotedVotes: 7500,
        badges: [
            { categories: [PrizeType.TOP_100_PHOTO, PrizeType.TOP_100_PHOTOGRAPHER], required: 5 },
            { categories: [PrizeType.TOP_50_PHOTO, PrizeType.TOP_50_PHOTOGRAPHER], required: 3 },
            { categories: [PrizeType.TOP_20_PHOTO, PrizeType.TOP_20_PHOTOGRAPHER], required: 1 },
        ],
    },
    {
        order: 8,
        levelName: LevelName.AVANTGARDE,
        votePower: 8,
        receivedVotes: 350000,
        promotedVotes: 10000,
        badges: [
            { categories: [PrizeType.TOP_100_PHOTO, PrizeType.TOP_100_PHOTOGRAPHER], required: 20 },
            { categories: [PrizeType.TOP_50_PHOTO, PrizeType.TOP_50_PHOTOGRAPHER], required: 5 },
            { categories: [PrizeType.TOP_20_PHOTO, PrizeType.TOP_20_PHOTOGRAPHER], required: 3 },
            { categories: [PrizeType.TOP_10_PHOTO, PrizeType.TOP_10_PHOTOGRAPHER], required: 1 },
        ],
    },
    {
        order: 9,
        levelName: LevelName.PRO,
        votePower: 9,
        receivedVotes: 750000,
        promotedVotes: 15000,
        badges: [
            { categories: [PrizeType.TOP_100_PHOTO, PrizeType.TOP_100_PHOTOGRAPHER], required: 30 },
            { categories: [PrizeType.TOP_50_PHOTO, PrizeType.TOP_50_PHOTOGRAPHER], required: 10 },
            { categories: [PrizeType.TOP_20_PHOTO, PrizeType.TOP_20_PHOTOGRAPHER], required: 5 },
            // Winning a contest means taking its Top Photo or Top Photographer
            // award, so either one counts. The row is still shown as Winner.
            {
                categories: [PrizeType.TOP_PHOTO, PrizeType.TOP_PHOTOGRAPHER],
                required: 1,
                displayAs: [PrizeType.WINNER],
            },
        ],
    },
];

// The level a new account is created with, and its voting power.
export const STARTING_LEVEL = LEVEL_RULES[0];
export const newUserLevelData = () => ({
    currentLevel: STARTING_LEVEL.order,
    voting_power: STARTING_LEVEL.votePower,
});

// Badge categories counted for a user's level progress. AMATEUR no longer
// gates a level (Apprentice is given at sign-up) but is still counted, so the
// badge totals the progress endpoint returns keep the same keys.
export const LEVEL_BADGE_TYPES = Array.from(
    new Set<PrizeType>([
        prizeTypes.AMATEUR,
        ...LEVEL_RULES.flatMap(rule => rule.badges.flatMap(badge => badge.categories)),
    ])
);
