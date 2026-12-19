import { NextRequest, NextResponse } from 'next/server';
import { formatPrismaDateOnly } from '@/src/utils/date';
import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';

export async function GET(request: NextRequest) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const friends = await prisma.friend.findMany({
      where: { userId, isDeleted: false },
      include: {
        tripMembers: {
          where: {
            isDeleted: false,
            trip: { isDeleted: false, OR: [{ userId }, { access: { some: { userId } } }] },
          },
          include: {
            trip: {
              select: { id: true, name: true, createdAt: true, startDate: true, isDeleted: true },
            },
          },
        },
      },
      orderBy: { participationCount: 'desc' },
    });

    const friendsWithTrips = friends.map(friend => ({
      ...friend,
      participationCount: friend.tripMembers.length,
      trips: friend.tripMembers
        .filter((tm) => !tm.trip.isDeleted)
        .map(tm => ({
        id: tm.trip.id,
        name: tm.trip.name,
        startDate: formatPrismaDateOnly(tm.trip.startDate) ?? null,
        createdAt: tm.trip.createdAt.toISOString(),
      })),
    }));

    return NextResponse.json(friendsWithTrips.sort((left, right) => right.participationCount - left.participationCount));
  } catch (error) {
    console.error('Get friends error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { name, description, isSelf } = await request.json();

    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    const friend = await prisma.$transaction(async tx => {
      if (isSelf) {
        await tx.user.update({ where: { id: userId }, data: { updatedAt: new Date() } });
        await tx.friend.updateMany({ where: { userId, isSelf: true }, data: { isSelf: false } });
      }
      return tx.friend.create({ data: { userId, name, isSelf, description: description || '' } });
    });

    return NextResponse.json(friend);
  } catch (error) {
    console.error('Create friend error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
