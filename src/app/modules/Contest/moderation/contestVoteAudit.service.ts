import httpstatus from "http-status";
import ApiError from "../../../../errors/ApiError";
import { checkObjectId } from "../../../../helpers/checkObjectId";
import { paginationHelper } from "../../../../helpers/paginationHelper";
import prisma from "../../../../shared/prisma";
import { Prisma } from "../../../../prismaClient";
import { countsForCurrentStint } from "../scoring/voteTally";

// Admin vote audit: who voted for which entry, and whose votes each entry got.
// The counts here are raw vote rows (every vote ever cast in the contest). The
// leaderboard score can differ: it adds voting power, banked and initial votes,
// and drops votes cast on an image that was later traded out (see voteTally.ts).
// Each vote in the detail list says whether it counts for the entry right now.

// Votes from accounts that were deleted later keep providerId null. They are
// grouped as one voter, addressed with this id.
export const DELETED_VOTER_ID = "deleted"

type VoteAuditQuery = {
    page?: unknown
    limit?: unknown
    search?: unknown
    voterId?: unknown
    contestPhotoId?: unknown
}

const userSelect = {id:true, username:true, fullName:true, avatar:true, email:true} as const
const photoSelect = {id:true, url:true, title:true} as const

const toSearch = (value:unknown) => typeof value === "string" && value.trim() ? value.trim().toLowerCase() : undefined

const getPaging = (query:VoteAuditQuery) => paginationHelper.calculatePagination({
    page:Number(query.page),
    limit:Number(query.limit),
})

const matchesSearch = (search:string, ...values:Array<string | null | undefined>) =>
    values.some(value => value?.toLowerCase().includes(search))

const assertObjectId = (value:string, label:string) => {
    if(!checkObjectId(value)){
        throw new ApiError(httpstatus.BAD_REQUEST, `Invalid ${label}`)
    }
}

const assertContestExists = async (contestId:string) => {
    assertObjectId(contestId, "contest id")
    const contest = await prisma.contest.findUnique({where:{id:contestId}, select:{id:true}})
    if(!contest){
        throw new ApiError(httpstatus.NOT_FOUND, "Contest not found")
    }
}

// Totals for the whole contest, whatever page or search is shown.
const summarizeGroups = (groups:Array<{_count:{_all:number}}>) => ({
    totalVotes:groups.reduce((sum, group) => sum + group._count._all, 0),
})

// One row per voter: how many votes they cast in this contest.
const getVoterSummary = async (contestId:string, query:VoteAuditQuery) => {
    const {page, limit, skip} = getPaging(query)
    const search = toSearch(query.search)

    const groups = await prisma.vote.groupBy({
        by:["providerId"],
        where:{contestId},
        _count:{_all:true},
        _sum:{power:true},
        _max:{createdAt:true},
    })

    const voterIds = groups.flatMap(group => group.providerId ? [group.providerId] : [])
    // Every voter's profile is needed to search by name, so load them up front
    // when searching. Without a search only the shown page is loaded.
    const loadUsers = (ids:string[]) => ids.length
        ? prisma.user.findMany({where:{id:{in:ids}}, select:userSelect})
        : Promise.resolve([])

    let rows = groups
    let users = search ? await loadUsers(voterIds) : []
    if(search){
        const matchingIds = new Set(
            users.filter(user => matchesSearch(search, user.username, user.fullName, user.email)).map(user => user.id)
        )
        rows = groups.filter(group => group.providerId && matchingIds.has(group.providerId))
    }

    rows = [...rows].sort((a, b) =>
        b._count._all - a._count._all
        || (b._max.createdAt?.getTime() ?? 0) - (a._max.createdAt?.getTime() ?? 0)
    )
    const pageRows = rows.slice(skip, skip + limit)

    if(!search){
        users = await loadUsers(pageRows.flatMap(group => group.providerId ? [group.providerId] : []))
    }
    const userById = new Map(users.map(user => [user.id, user]))

    return {
        voters:pageRows.map(group => ({
            voterId:group.providerId ?? DELETED_VOTER_ID,
            voter:group.providerId ? userById.get(group.providerId) ?? null : null,
            votesCast:group._count._all,
            votePower:group._sum.power ?? 0,
            lastVotedAt:group._max.createdAt,
        })),
        totals:{...summarizeGroups(groups), uniqueVoters:groups.length},
        meta:paginationHelper.getPaginationMetaData(page, limit, rows.length),
    }
}

// One row per entry (contest photo slot): how many votes it received.
const getPhotoSummary = async (contestId:string, query:VoteAuditQuery) => {
    const {page, limit, skip} = getPaging(query)
    const search = toSearch(query.search)

    const [groups, entries] = await Promise.all([
        prisma.vote.groupBy({
            by:["contestPhotoId"],
            where:{contestId},
            _count:{_all:true},
            _sum:{power:true},
            _max:{createdAt:true},
        }),
        prisma.contestPhoto.findMany({
            where:{contestId},
            select:{
                id:true,
                title:true,
                photoId:true,
                createdAt:true,
                photo:{select:photoSelect},
                participant:{select:{user:{select:userSelect}}},
            },
        }),
    ])

    const groupByEntryId = new Map(groups.map(group => [group.contestPhotoId, group]))

    // Entries without votes are listed too, so an admin can see who got none.
    // A withdrawn or removed entry with no votes has nothing to show.
    let rows = entries
        .filter(entry => entry.photoId || groupByEntryId.has(entry.id))
        .map(entry => {
            const group = groupByEntryId.get(entry.id)
            return {
                contestPhotoId:entry.id,
                title:entry.title ?? entry.photo?.title ?? null,
                photo:entry.photo ?? null,
                isRemoved:!entry.photoId,
                owner:entry.participant?.user ?? null,
                votesReceived:group?._count._all ?? 0,
                votePower:group?._sum.power ?? 0,
                lastVotedAt:group?._max.createdAt ?? null,
            }
        })

    if(search){
        rows = rows.filter(row => matchesSearch(
            search, row.title, row.owner?.username, row.owner?.fullName, row.owner?.email
        ))
    }

    rows.sort((a, b) =>
        b.votesReceived - a.votesReceived
        || (b.lastVotedAt?.getTime() ?? 0) - (a.lastVotedAt?.getTime() ?? 0)
    )

    return {
        photos:rows.slice(skip, skip + limit),
        totals:{...summarizeGroups(groups), entriesWithVotes:groups.length},
        meta:paginationHelper.getPaginationMetaData(page, limit, rows.length),
    }
}

const getContestVoteSummary = async (contestId:string, groupBy:unknown, query:VoteAuditQuery) => {
    await assertContestExists(contestId)
    if(groupBy === "photo"){
        return getPhotoSummary(contestId, query)
    }
    if(groupBy === undefined || groupBy === "voter"){
        return getVoterSummary(contestId, query)
    }
    throw new ApiError(httpstatus.BAD_REQUEST, "groupBy must be 'voter' or 'photo'")
}

// The individual votes, newest first. Filter by voter, by entry, or both.
const getContestVotes = async (contestId:string, query:VoteAuditQuery) => {
    await assertContestExists(contestId)
    const {page, limit, skip} = getPaging(query)

    const where:Prisma.VoteWhereInput = {contestId}
    if(typeof query.voterId === "string" && query.voterId){
        if(query.voterId === DELETED_VOTER_ID){
            where.providerId = null
        }else{
            assertObjectId(query.voterId, "voter id")
            where.providerId = query.voterId
        }
    }
    if(typeof query.contestPhotoId === "string" && query.contestPhotoId){
        assertObjectId(query.contestPhotoId, "contest photo id")
        where.contestPhotoId = query.contestPhotoId
    }

    const [total, votes] = await Promise.all([
        prisma.vote.count({where}),
        prisma.vote.findMany({
            where,
            orderBy:{createdAt:"desc"},
            skip,
            take:limit,
            select:{
                id:true,
                type:true,
                power:true,
                createdAt:true,
                photoRefId:true,
                provider:{select:userSelect},
                photo:{
                    select:{
                        id:true,
                        title:true,
                        photoId:true,
                        stintStartedAt:true,
                        createdAt:true,
                        photo:{select:photoSelect},
                        participant:{select:{user:{select:userSelect}}},
                    },
                },
            },
        }),
    ])

    // A vote is for the image that was in the entry when it was cast. After a
    // trade that is no longer the entry's current image, so load it separately.
    const tradedOutIds = [...new Set(votes.flatMap(vote =>
        vote.photoRefId && vote.photoRefId !== vote.photo.photoId ? [vote.photoRefId] : []
    ))]
    const tradedOutPhotos = tradedOutIds.length
        ? await prisma.userPhoto.findMany({where:{id:{in:tradedOutIds}}, select:photoSelect})
        : []
    const photoById = new Map(tradedOutPhotos.map(photo => [photo.id, photo]))

    return {
        votes:votes.map(vote => {
            const entry = vote.photo
            // A null photoRefId is a vote from before trades were tracked; it
            // belongs to whichever image is in the entry.
            const votedPhoto = !vote.photoRefId || vote.photoRefId === entry.photoId
                ? entry.photo ?? null
                : photoById.get(vote.photoRefId) ?? null

            return {
                id:vote.id,
                type:vote.type,
                power:vote.power,
                createdAt:vote.createdAt,
                countsForCurrentPhoto:Boolean(entry.photoId) && countsForCurrentStint(entry, vote),
                voter:vote.provider ?? null,
                votedPhoto,
                entry:{
                    contestPhotoId:entry.id,
                    title:entry.title ?? entry.photo?.title ?? null,
                    currentPhoto:entry.photo ?? null,
                    isRemoved:!entry.photoId,
                    owner:entry.participant?.user ?? null,
                },
            }
        }),
        meta:paginationHelper.getPaginationMetaData(page, limit, total),
    }
}

export const contestVoteAuditService = {
    getContestVoteSummary,
    getContestVotes,
}
