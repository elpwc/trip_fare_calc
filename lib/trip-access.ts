import type { Settlement } from '@/src/types';
import prisma from '@/lib/prisma';
import { formatPrismaDateOnly } from '@/src/utils/date';
import { Prisma } from '@prisma/client';

function isMissingTableError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2021';
}

export type TripAccessResult = {
  trip: {
    id: string;
    userId: string;
    name: string;
    description: string | null;
    isDeleted: boolean;
    revision: number;
  };
  isOwner: boolean;
  canEdit: boolean;
};

export type TripCollaborator = {
  id: string;
  name: string;
  joinedAt: string;
};

export type TripShareHistoryUser = {
  id: string;
  name: string;
  isActive: boolean;
};

export async function getTripAccess(userId: string, tripId: string): Promise<TripAccessResult | null> {
  const trip = await prisma.trip.findFirst({
    where: { id: tripId, isDeleted: false },
    select: { id: true, userId: true, name: true, description: true, isDeleted: true, revision: true },
  });

  if (!trip) {
    return null;
  }

  if (trip.userId === userId) {
    return { trip, isOwner: true, canEdit: true };
  }

  const access = await prisma.tripAccess.findUnique({
    where: {
      tripId_userId: { tripId, userId },
    },
  });

  if (!access) {
    return null;
  }

  return { trip, isOwner: false, canEdit: true };
}

export async function getAccessibleTripIds(userId: string): Promise<string[]> {
  const [owned, shared] = await Promise.all([
    prisma.trip.findMany({
      where: { userId, isDeleted: false },
      select: { id: true },
    }),
    prisma.tripAccess.findMany({
      where: { userId, trip: { isDeleted: false } },
      select: { tripId: true },
    }),
  ]);

  return [...owned.map((t) => t.id), ...shared.map((a) => a.tripId)];
}

export async function grantTripAccess(tripId: string, userId: string, shareHash?: string) {
  return prisma.$transaction(async tx => {
    const changed = await tx.trip.updateMany({
      where: { id: tripId, isDeleted: false, ...(shareHash && { share: { passwordHash: shareHash } }) },
      data: { revision: { increment: 1 } },
    });
    if (!changed.count) return false;
    const trip = await tx.trip.findUniqueOrThrow({ where: { id: tripId }, select: { userId: true } });
    const ownerUserId = trip.userId;
    const coeditorUserId = userId;
    await tx.tripAccess.upsert({
      where: { tripId_userId: { tripId, userId } },
      create: { tripId, userId }, update: {},
    });
    await tx.tripCollaboratorHistory.upsert({
      where: { tripId_userId: { tripId, userId } },
      create: { tripId, userId }, update: { updatedAt: new Date() },
    });
    await tx.userCoeditHistory.upsert({
      where: { ownerUserId_coeditorUserId: { ownerUserId, coeditorUserId } },
      create: { ownerUserId, coeditorUserId }, update: { updatedAt: new Date(), hidden: false },
    });
    const self = await tx.friend.findFirst({ where: { userId, isSelf: true, isDeleted: false } });
    if (self) {
      const friendId = self.id;
      const member = await tx.tripMember.findUnique({ where: { tripId_friendId: { tripId, friendId } } });
      if (!member || member.isDeleted) {
        await tx.tripMember.upsert({
          where: { tripId_friendId: { tripId, friendId } },
          create: { tripId, friendId }, update: { isDeleted: false },
        });
        await tx.friend.update({ where: { id: friendId }, data: { participationCount: { increment: 1 } } });
      }
    }
    return true;
  });
}

export async function canInviteCoeditor(ownerUserId: string, tripId: string, targetUserId: string) {
  try {
    const userHistory = await prisma.userCoeditHistory.findUnique({
      where: {
        ownerUserId_coeditorUserId: { ownerUserId, coeditorUserId: targetUserId },
      },
    });
    if (userHistory) return !userHistory.hidden;
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
  }

  const tripHistory = await prisma.tripCollaboratorHistory.findUnique({
    where: { tripId_userId: { tripId, userId: targetUserId } },
  });

  return !!tripHistory;
}

const tripInclude = {
  members: {
    where: { isDeleted: false },
    include: {
      friend: {
        select: { id: true, name: true, description: true, participationCount: true, isSelf: true, userId: true },
      },
    },
  },
  bills: {
    where: { isDeleted: false },
    select: {
      id: true,
      payerId: true,
      recordedRate: true,
      version: true,
      amount: true,
      currency: true,
      latitude: true,
      longitude: true,
      owedFriends: {
        where: { isDeleted: false },
        select: { id: true, friendId: true, shareAmount: true, isCustomShare: true },
      },
      name: true,
      category: true,
      status: true,
      paymentMethod: true,
      description: true,
      createdAt: true,
      userId: true,
      user: { select: { id: true, name: true } },
    },
  },
  user: {
    select: { id: true, name: true },
  },
  share: {
    select: { id: true },
  },
  access: {
    include: {
      user: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'asc' as const },
  },
} as const;

function buildShareHistory(
  trip: NonNullable<Awaited<ReturnType<typeof fetchTripWithDetails>>>,
  ownerCoeditHistory: Awaited<ReturnType<typeof fetchOwnerCoeditHistory>>,
) {
  const activeCollaboratorIds = new Set(trip.access.map((entry) => entry.userId));
  const historyMap = new Map<string, TripShareHistoryUser>();

  for (const entry of ownerCoeditHistory) {
    historyMap.set(entry.coeditorUserId, {
      id: entry.coeditor.id,
      name: entry.coeditor.name,
      isActive: activeCollaboratorIds.has(entry.coeditorUserId),
    });
  }

  return Array.from(historyMap.values());
}

export async function fetchOwnerCoeditHistory(ownerUserId: string) {
  try {
    return await prisma.userCoeditHistory.findMany({
      where: { ownerUserId, hidden: false },
      include: {
        coeditor: { select: { id: true, name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  } catch (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
}

export async function fetchTripList(userId: string) {
  const [trips, history] = await Promise.all([
    prisma.trip.findMany({
      where: { isDeleted: false, OR: [{ userId }, { access: { some: { userId } } }] },
      orderBy: { createdAt: 'desc' },
      include: {
        ...tripInclude,
        bills: {
          ...tripInclude.bills,
          select: { ...tripInclude.bills.select, recordedRate: false },
        },
      },
    }),
    fetchOwnerCoeditHistory(userId),
  ]);
  return trips.map(trip => ({
    ...formatTripResponse({
      ...trip, ownerCoeditHistory: history,
      bills: trip.bills.map(bill => ({ ...bill, recordedRate: null })),
    }, userId),
    settlements: [],
  }));
}

export async function fetchTripWithDetails(tripId: string) {
  const trip = await prisma.trip.findFirst({
    where: { id: tripId, isDeleted: false },
    include: tripInclude,
  });

  if (!trip) return null;

  const ownerCoeditHistory = await fetchOwnerCoeditHistory(trip.userId);

  return { ...trip, ownerCoeditHistory };
}

export function formatTripMemberForViewer(
  friend: {
    id: string;
    name: string;
    description: string | null;
    participationCount: number;
    isSelf: boolean;
    userId: string;
  },
  viewerUserId: string,
) {
  return {
    id: friend.id,
    name: friend.name,
    description: friend.description ?? '',
    participationCount: friend.participationCount,
    isSelf: Boolean(viewerUserId) && friend.userId === viewerUserId && friend.isSelf,
  };
}

export function formatTripResponse(
  trip: NonNullable<Awaited<ReturnType<typeof fetchTripWithDetails>>>,
  viewerUserId: string,
) {
  const batches = (trip.settlements ?? []) as Settlement[];
  const closed = new Set(batches.filter(batch => batch.complete).flatMap(batch => batch.billIds));
  return {
    id: trip.id,
    revision: trip.revision,
    settlements: trip.settlements ?? [],
    name: trip.name,
    description: trip.description,
    recordBillLocation: trip.recordBillLocation,
    startDate: formatPrismaDateOnly(trip.startDate),
    createdAt: trip.createdAt,
    members: trip.members.map((tm) => formatTripMemberForViewer(tm.friend, viewerUserId)),
    bills: trip.bills.map((bill) => ({
      id: bill.id,
      payerId: bill.payerId,
      recordedRate: bill.recordedRate,
      version: bill.version,
      amount: bill.amount,
      currency: bill.currency,
      latitude: bill.userId === viewerUserId ? bill.latitude : null,
      longitude: bill.userId === viewerUserId ? bill.longitude : null,
      owedFriends: bill.owedFriends.map((owed) => ({
        id: owed.id,
        friendId: owed.friendId,
        shareAmount: owed.shareAmount,
        isCustomShare: owed.isCustomShare,
      })),
      name: bill.name,
      category: bill.category,
      status: closed.has(bill.id) ? 'SETTLED' : bill.status,
      paymentMethod: bill.paymentMethod,
      description: bill.description,
      createdAt: bill.createdAt,
      createdById: bill.userId,
      createdByName: bill.user.name,
    })),
    isOwner: trip.userId === viewerUserId,
    ownerName: trip.user.name,
    ownerUserId: trip.userId,
    isShared: !!trip.share,
    collaboratorCount: trip.access.length,
    collaborators: trip.access.map((entry) => ({
      id: entry.user.id,
      name: entry.user.name,
      joinedAt: entry.createdAt.toISOString(),
    })),
    shareHistory: trip.userId === viewerUserId ? buildShareHistory(trip, trip.ownerCoeditHistory) : [],
  };
}

export async function removeCoeditorHistory(ownerUserId: string, tripId: string, targetUserId: string) {
  const ops = [
    prisma.trip.update({ where: { id: tripId }, data: { revision: { increment: 1 } } }),
    prisma.tripCollaboratorHistory.deleteMany({
      where: { tripId, userId: targetUserId },
    }),
  ];

  try {
    await prisma.$transaction([
      ...ops,
      prisma.userCoeditHistory.updateMany({
        where: { ownerUserId, coeditorUserId: targetUserId },
        data: { hidden: true },
      }),
    ]);
  } catch (error) {
    if (isMissingTableError(error)) {
      await prisma.$transaction(ops);
      return;
    }
    throw error;
  }
}
