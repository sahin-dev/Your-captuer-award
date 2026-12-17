import prisma from '../../../shared/prisma';
import ApiError from '../../../errors/ApiError';
import httpstatus from 'http-status';
import globalEventHandler from '../../event/eventEmitter';
import Events from '../../event/events.constant';
import { paginationHelper } from '../../../helpers/paginationHelper';
import { profileCache } from '../Profile/profile.cache';
import { assertUserVisible, getBlockedUserIds } from '../User/userVisibility';

// Blocked accounts are left out of follower/following lists and counts, and
// cannot be newly followed. Blocking clears the cached lists of everyone
// connected to the account (userBlock.service).
const visibleFollower = async () => ({ followerId: { notIn: await getBlockedUserIds() } });
const visibleFollowing = async () => ({ followingId: { notIn: await getBlockedUserIds() } });


export const handleFollowUnfollow = async (followerId:string, followingId:string) => {

    const existingFollow = await prisma.follow.findUnique({where:{followerId_followingId:{followerId, followingId}}})

    if (existingFollow){
        return handleUnfollowUser(existingFollow.id)
    }
    await assertUserVisible(followingId, { id: followerId })
    return handleFollowUser(followerId, followingId)
}

//If user does not follow previously, Add a new follower

export const handleFollowUser = async (followerId: string, followingId: string) => {
    if(followerId === followingId){
        throw new ApiError(httpstatus.BAD_REQUEST, "You cannot follow yourself")
    }
    const follow = await prisma.follow.create({
        data: { followerId, followingId }
    });
    await profileCache.invalidateUsers([followerId, followingId]);

    //Publish new follower event
    globalEventHandler.publish(Events.NEW_FOLLOWER,followingId)

    return follow;
};



export const handleUnfollowUser = async (followId:string) => {
    const follow = await prisma.follow.findUnique({
        where:{id:followId},
        select:{followerId:true, followingId:true}
    });
    await prisma.follow.delete({ where: { id: followId } });
    if(follow){
        await profileCache.invalidateUsers([follow.followerId, follow.followingId]);
    }
};



export const getFollowerCount = async (userId:string) => {
    const count = await profileCache.getUserData(
        userId,
        "follower-count",
        {},
        async () => prisma.follow.count({where:{followingId:userId, ...await visibleFollower()}})
    )

    return count
}

export const getFollowingCount = async (userId:string)=>{
    const count = await profileCache.getUserData(
        userId,
        "following-count",
        {},
        async () => prisma.follow.count({where:{followerId:userId, ...await visibleFollowing()}})
    )
    return count
}


export const handleGetMyFollowers = async (userId:string, page: number = 1, limit: number = 10)=>{
    const { skip, limit: paginationLimit } = paginationHelper.calculatePagination({ page, limit });

    const {followers, total} = await profileCache.getUserData(
        userId,
        "followers",
        {page, limit:paginationLimit},
        async () => {
            const where = {followingId:userId, ...await visibleFollower()}
            const [followers, total] = await Promise.all([
                prisma.follow.findMany({
                    where, 
                    skip,
                    take: paginationLimit,
                    include:{follower:{select:{id:true, avatar:true, fullName:true, firstName:true, lastName:true}}},
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
                }),
                prisma.follow.count({where})
            ])
            return {followers, total}
        }
    )

    const followerIds = followers.map(follow => follow.follower.id)
    const followedByMe = await prisma.follow.findMany({
        where:{followerId:userId, followingId:{in:followerIds}},
        select:{followingId:true}
    })
    const followedByMeIds = new Set(followedByMe.map(follow => follow.followingId))
    const data = followers.map(follow => ({
        ...follow,
        isFollowedByMe:followedByMeIds.has(follow.follower.id)
    }))

    const meta = paginationHelper.getPaginationMetaData(page, paginationLimit, total);

    return { data, meta };
}

export const handleGetMyFollowings = async (userId:string, page: number = 1, limit: number = 10) => {
    const { skip, limit: paginationLimit } = paginationHelper.calculatePagination({ page, limit });

    const {followings, total} = await profileCache.getUserData(
        userId,
        "followings",
        {page, limit:paginationLimit},
        async () => {
            const where = {followerId:userId, ...await visibleFollowing()}
            const [followings, total] = await Promise.all([
                prisma.follow.findMany({
                    where, 
                    skip,
                    take: paginationLimit,
                    include:{following:{select:{id:true, avatar:true, fullName:true, firstName:true, lastName:true}}},
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
                }),
                prisma.follow.count({where})
            ])
            return {followings, total}
        }
    )

    const meta = paginationHelper.getPaginationMetaData(page, paginationLimit, total);

    return { data: followings, meta };
}

export const handleGetOtherUserFollowers = async (myId: string, targetUserId: string, page: number = 1, limit: number = 10) => {
    await assertUserVisible(targetUserId, { id: myId });
    const { skip, limit: paginationLimit } = paginationHelper.calculatePagination({ page, limit });

    const {followers, total} = await profileCache.getUserData(
        targetUserId,
        "followers",
        {page, limit:paginationLimit},
        async () => {
            const where = { followingId: targetUserId, ...await visibleFollower() };
            const [followers, total] = await Promise.all([
                prisma.follow.findMany({
                    where,
                    skip,
                    take: paginationLimit,
                    include: { follower: { select: { id: true, avatar: true, fullName: true, firstName: true, lastName: true } } },
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
                }),
                prisma.follow.count({ where })
            ])
            return {followers, total}
        }
    );

    const followerIds = followers.map(f => f.follower.id);
    const myFollows = await prisma.follow.findMany({
        where: {
            followerId: myId,
            followingId: { in: followerIds }
        },
        select: { followingId: true }
    });

    const myFollowedSet = new Set(myFollows.map(f => f.followingId));

    const data = followers.map(f => ({
        ...f,
        isFollowedByMe: myFollowedSet.has(f.follower.id)
    }));

    const meta = paginationHelper.getPaginationMetaData(page, paginationLimit, total);

    return { data, meta };
};

export const handleGetOtherUserFollowings = async (myId: string, targetUserId: string, page: number = 1, limit: number = 10) => {
    await assertUserVisible(targetUserId, { id: myId });
    const { skip, limit: paginationLimit } = paginationHelper.calculatePagination({ page, limit });

    const {followings, total} = await profileCache.getUserData(
        targetUserId,
        "followings",
        {page, limit:paginationLimit},
        async () => {
            const where = { followerId: targetUserId, ...await visibleFollowing() };
            const [followings, total] = await Promise.all([
                prisma.follow.findMany({
                    where,
                    skip,
                    take: paginationLimit,
                    include: { following: { select: { id: true, avatar: true, fullName: true, firstName: true, lastName: true } } },
                    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
                }),
                prisma.follow.count({ where })
            ])
            return {followings, total}
        }
    );

    const followingIds = followings.map(f => f.following.id);
    const myFollows = await prisma.follow.findMany({
        where: {
            followerId: myId,
            followingId: { in: followingIds }
        },
        select: { followingId: true }
    });

    const myFollowedSet = new Set(myFollows.map(f => f.followingId));

    const data = followings.map(f => ({
        ...f,
        isFollowedByMe: myFollowedSet.has(f.following.id)
    }));

    const meta = paginationHelper.getPaginationMetaData(page, paginationLimit, total);

    return { data, meta };
};

export const followService  ={
    getFollowerCount,
    getFollowingCount,
    handleGetOtherUserFollowers,
    handleGetOtherUserFollowings
}
