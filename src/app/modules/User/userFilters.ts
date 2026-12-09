import { Prisma, UserRole } from "../../../prismaClient"

export type UserListFilters = {
    search?: string
    role?: string
    status?: string
}

// The admin user list and the user export filter the same way, so an export
// always matches what the table shows for the same search, role and status.
export const buildUserListWhere = (filters: UserListFilters): Prisma.UserWhereInput => {
    const where: Prisma.UserWhereInput = {}

    if (filters.search) {
        where.OR = [
            { fullName: { contains: filters.search, mode: 'insensitive' } },
            { email: { contains: filters.search, mode: 'insensitive' } },
            { username: { contains: filters.search, mode: 'insensitive' } }
        ]
    }

    if (filters.role) {
        where.role = filters.role as UserRole
    }

    if (filters.status === 'blocked') {
        where.isBlocked = true
    } else if (filters.status === 'active') {
        where.isBlocked = false
        where.isDeleted = false
    } else if (filters.status === 'deleted') {
        where.isDeleted = true
    }

    return where
}
