import ApiError from '../../../errors/ApiError';
import prisma from '../../../shared/prisma';
import httpStatus from 'http-status'
import { paginationHelper } from '../../../helpers/paginationHelper';
import { getBlockedUserIds } from '../User/userVisibility';
import {
    notifyCommentReceived,
    notifyCommentReplyReceived,
} from '../Notification/notificationOrchestrator';

const getCommenterName = (provider: {
    fullName?: string | null;
    firstName?: string | null;
    lastName?: string | null;
}) => {
    const fullName = provider.fullName?.trim();
    const name = [provider.firstName, provider.lastName].filter(Boolean).join(" ").trim();
    return fullName || name || "Someone";
}

export const handlePostComment = async (providerId: string,  text: string,photoId?: string, replyTo?:string ) => {
    

    if(replyTo){
        const parentComment = await prisma.comment.findUnique({where:{id:replyTo}})
        if(!parentComment){
            throw new ApiError(httpStatus.NOT_FOUND, "comment not found to reply")
        }
        const comment = await prisma.comment.create({
            data: { providerId,  text,parentId:replyTo},
            include:{provider:{select:{id:true, avatar:true, fullName:true, firstName:true, lastName:true}}}
        });

        if(parentComment.providerId !== providerId){
            await notifyCommentReplyReceived(
                parentComment.providerId,
                comment.id,
                parentComment.id,
                providerId,
                getCommenterName(comment.provider),
                text,
                parentComment.photoId,
            )
        }

        return comment
    }
    if(!photoId){
        throw new ApiError(httpStatus.BAD_REQUEST, "photo id is required")
    }
     const photo = await prisma.userPhoto.findUnique({where:{id:photoId}})

    if(!photo){
        throw new ApiError(httpStatus.NOT_FOUND, "photo not found")
    }
    const comment = await prisma.comment.create({
        data: { providerId, photoId, text },
        include:{provider:{select:{id:true, avatar:true, fullName:true, firstName:true, lastName:true}}}
    });

    if(photo.userId !== providerId){
        await notifyCommentReceived(
            photo.userId,
            photo.id,
            comment.id,
            providerId,
            getCommenterName(comment.provider),
            text,
            photo.title,
        )
    }

    return comment;
};

export const handleGetUserComments = async (photoId: string, page: number = 1, limit: number = 10) => {
    const { skip, limit: paginationLimit } = paginationHelper.calculatePagination({ page, limit });

    // Comments and replies by blocked accounts are hidden.
    const visibleAuthor = { providerId: { notIn: await getBlockedUserIds() } };
    const comments = await prisma.comment.findMany({
        where: { photoId, ...visibleAuthor },
        skip,
        take: paginationLimit,
        include: { provider: {select:{avatar:true, fullName:true, firstName:true, lastName:true}} ,commentReplies:
    {where: visibleAuthor, include:{commentReplies:{where: visibleAuthor, include:{provider:{select:{avatar:true, firstName:true,lastName:true, fullName:true}}}}, provider:{select:{avatar:true, fullName:true, firstName:true, lastName:true}}},}},
        orderBy:[{createdAt:"desc"}, {id:"desc"}]
    });
    
    const total = await prisma.comment.count({where: { photoId, ...visibleAuthor }});
    const meta = paginationHelper.getPaginationMetaData(page, paginationLimit, total);

    return { data: comments, meta };
};


export const getAll = async (photoId:string)=>{
    const comments = await prisma.comment.findMany({where:{photoId}})

    return comments
}

const collectReplyLevels = async (commentId:string) => {
    const levels:string[][] = []
    let currentParentIds = [commentId]

    while(currentParentIds.length){
        const replies = await prisma.comment.findMany({
            where:{parentId:{in:currentParentIds}},
            select:{id:true}
        })
        const replyIds = replies.map(reply => reply.id)
        if(!replyIds.length){
            break
        }

        levels.push(replyIds)
        currentParentIds = replyIds
    }

    return levels
}

export const handlDeleteComment = async (userId:string,commentId:string)=>{
    const comment = await prisma.comment.findUnique({where:{id:commentId}})
    if(!comment || comment.providerId !== userId){
        throw new ApiError(httpStatus.BAD_REQUEST, "unable to delete the comment")
    }
    const replyLevels = await collectReplyLevels(commentId)
    const deletedComment = await prisma.$transaction(async (tx) => {
        for(const replyIds of replyLevels.reverse()){
            await tx.comment.deleteMany({where:{id:{in:replyIds}}})
        }

        return await tx.comment.delete({where:{id:commentId}})
    })

    return deletedComment
}

export const handleUpdateComment = async (commentId:string, updatedText:string)=>{
    const updatedComment = await prisma.comment.update({where:{id:commentId}, data:{text:updatedText}})
    return updatedComment
}
