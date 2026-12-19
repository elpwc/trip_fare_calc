import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';
import { fetchTripList, fetchTripWithDetails, formatTripResponse } from '@/lib/trip-access';
import { dateOnlyStringToUtcDate, isDateOnlyString } from '@/src/utils/date';

export async function GET(request: NextRequest) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    return NextResponse.json(await fetchTripList(userId));
  } catch (error) {
    console.error('Get trips error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { name, startDate, description, recordBillLocation, friendIds = [] } = await request.json();

    if ((startDate && !isDateOnlyString(startDate)) || !Array.isArray(friendIds) ||
        friendIds.some(id => typeof id !== 'string') || new Set(friendIds).size !== friendIds.length) {
      return NextResponse.json({ error: 'Invalid date or members' }, { status: 400 });
    }
    if (typeof name !== 'string' || !name.trim()) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    const trip = await prisma.$transaction(async tx => {
      const where = { userId, isDeleted: false, id: { in: friendIds } };
      if (await tx.friend.count({ where }) !== friendIds.length) return null;
      const result = await tx.trip.create({
        data: {
          userId, name: name.trim(), description: description || '',
          recordBillLocation: recordBillLocation !== false,
          startDate: startDate ? dateOnlyStringToUtcDate(startDate) : null,
          members: { create: friendIds.map(friendId => ({ friendId })) },
        },
      });
      await tx.friend.updateMany({ where, data: { participationCount: { increment: 1 } } });
      return result;
    });
    if (!trip) return NextResponse.json({ error: 'Invalid participants' }, { status: 400 });

    const tripWithDetails = await fetchTripWithDetails(trip.id);
    if (!tripWithDetails) {
      return NextResponse.json({ error: 'Failed to create trip' }, { status: 500 });
    }

    return NextResponse.json(formatTripResponse(tripWithDetails, userId));
  } catch (error) {
    console.error('Create trip error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
