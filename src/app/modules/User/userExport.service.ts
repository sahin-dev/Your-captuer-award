import httpstatus from "http-status"
import ApiError from "../../../errors/ApiError"
import prisma from "../../../shared/prisma"
import { Prisma } from "../../../prismaClient"
import { buildUserListWhere } from "./userFilters"

// Admin export of registered users. The dashboard builds the CSV / Excel / PDF
// file; this returns the rows. Only the fields the admin picked are read and
// sent, and secrets (password, tokens, Stripe ids) are never exportable.

// One export is capped so a single request cannot pull the whole collection
// into memory. The response says when the cap cut the list short.
export const MAX_USER_EXPORT_ROWS = 50000

export const USER_EXPORT_FIELDS = [
    "name",
    "firstName",
    "lastName",
    "username",
    "email",
    "phone",
    "country",
    "location",
    "dateOfBirth",
    "role",
    "status",
    "level",
    "votingPower",
    "totalVotes",
    "plan",
    "signUpMethod",
    "photosUploaded",
    "contestsJoined",
    "followers",
    "registeredAt",
] as const

export type UserExportField = typeof USER_EXPORT_FIELDS[number]

type UserExportQuery = {
    from?: unknown
    to?: unknown
    fields?: unknown
    search?: unknown
    role?: unknown
    status?: unknown
}

const asString = (value:unknown) => typeof value === "string" && value.trim() ? value.trim() : undefined

const parseDate = (value:unknown, label:string) => {
    const text = asString(value)
    if(!text) return undefined
    const date = new Date(text)
    if(Number.isNaN(date.getTime())){
        throw new ApiError(httpstatus.BAD_REQUEST, `Invalid '${label}' date`)
    }
    return date
}

const parseFields = (value:unknown):UserExportField[] => {
    const requested = (asString(value) ?? "").split(",").map(field => field.trim()).filter(Boolean)
    if(requested.length === 0){
        throw new ApiError(httpstatus.BAD_REQUEST, "Select at least one field to export")
    }
    const unknown = requested.filter(field => !(USER_EXPORT_FIELDS as readonly string[]).includes(field))
    if(unknown.length){
        throw new ApiError(httpstatus.BAD_REQUEST, `Unknown export field(s): ${unknown.join(", ")}`)
    }
    // Keep the canonical column order, whatever order they were sent in.
    return USER_EXPORT_FIELDS.filter(field => requested.includes(field))
}

// Which database columns each export field needs.
const buildSelect = (fields:UserExportField[]):Prisma.UserSelect => {
    const has = (...keys:UserExportField[]) => keys.some(key => fields.includes(key))
    const counts = {
        ...(has("photosUploaded") && {userPhotos:true}),
        ...(has("contestsJoined") && {ContestParticipant:true}),
        // Despite the names, User.followings holds the Follow rows where this
        // user is being followed - i.e. their followers (see follow.count in
        // followe.service.ts).
        ...(has("followers") && {followings:true}),
    }

    return {
        id:true,
        ...(has("name", "firstName") && {firstName:true}),
        ...(has("name", "lastName") && {lastName:true}),
        ...(has("name") && {fullName:true}),
        ...(has("username") && {username:true}),
        ...(has("email") && {email:true}),
        ...(has("phone") && {phone:true}),
        ...(has("country") && {country:true}),
        ...(has("location") && {location:true}),
        ...(has("dateOfBirth") && {dateOfBirth:true}),
        ...(has("role") && {role:true}),
        ...(has("status") && {isBlocked:true, isDeleted:true}),
        ...(has("level") && {level:{select:{level:{select:{level:true, levelName:true}}}}}),
        ...(has("votingPower") && {voting_power:true}),
        ...(has("totalVotes") && {totalVotes:true}),
        ...(has("plan") && {purchased_plan:true}),
        ...(has("signUpMethod") && {socialProvider:true}),
        ...(Object.keys(counts).length && {_count:{select:counts}}),
        createdAt:true,
    }
}

const titleCase = (value:string) =>
    value.toLowerCase().replace(/_/g, " ").replace(/\b\w/g, letter => letter.toUpperCase())

const toRow = (user:any, fields:UserExportField[]) => {
    const value = (field:UserExportField) => {
        switch(field){
            case "name":
                return user.fullName || [user.firstName, user.lastName].filter(Boolean).join(" ") || null
            case "firstName": return user.firstName ?? null
            case "lastName": return user.lastName ?? null
            case "username": return user.username ?? null
            case "email": return user.email ?? null
            case "phone": return user.phone ?? null
            case "country": return user.country ?? null
            case "location": return user.location ?? null
            case "dateOfBirth": return user.dateOfBirth ?? null
            case "role": return user.role ? titleCase(user.role) : null
            case "status": return user.isDeleted ? "Deleted" : user.isBlocked ? "Blocked" : "Active"
            case "level": {
                const level = user.level?.level
                return level ? `${level.level} - ${titleCase(level.levelName)}` : null
            }
            case "votingPower": return user.voting_power ?? null
            case "totalVotes": return user.totalVotes ?? null
            case "plan": return user.purchased_plan ? titleCase(user.purchased_plan) : null
            case "signUpMethod": return user.socialProvider ? titleCase(user.socialProvider) : "Email"
            case "photosUploaded": return user._count?.userPhotos ?? 0
            case "contestsJoined": return user._count?.ContestParticipant ?? 0
            case "followers": return user._count?.followings ?? 0
            case "registeredAt": return user.createdAt
        }
    }
    return Object.fromEntries(fields.map(field => [field, value(field)]))
}

const exportUsers = async (query:UserExportQuery) => {
    const fields = parseFields(query.fields)
    const from = parseDate(query.from, "from")
    const to = parseDate(query.to, "to")
    if(from && to && from > to){
        throw new ApiError(httpstatus.BAD_REQUEST, "'from' date must be before 'to' date")
    }

    const where:Prisma.UserWhereInput = {
        ...buildUserListWhere({
            search:asString(query.search),
            role:asString(query.role),
            status:asString(query.status),
        }),
        ...((from || to) && {createdAt:{...(from && {gte:from}), ...(to && {lte:to})}}),
    }

    const [total, users] = await Promise.all([
        prisma.user.count({where}),
        prisma.user.findMany({
            where,
            select:buildSelect(fields),
            orderBy:{createdAt:"desc"},
            take:MAX_USER_EXPORT_ROWS,
        }),
    ])

    return {
        fields,
        users:users.map(user => toRow(user, fields)),
        total,
        exported:users.length,
        truncated:total > users.length,
        maxRows:MAX_USER_EXPORT_ROWS,
    }
}

export const userExportService = {
    exportUsers,
}
