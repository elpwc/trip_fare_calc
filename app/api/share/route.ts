import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';
import { fetchTripWithDetails, formatTripResponse, grantTripAccess } from '@/lib/trip-access';

async function verifySharePassword(token: string, password: string) {
  const share = await prisma.tripShare.findUnique({
    where: { shareToken: token },
    include: {
      trip: {
        select: { id: true, isDeleted: true, userId: true },
      },
    },
  });

  if (!share || share.trip.isDeleted) {
    return null;
  }

  const valid = await bcrypt.compare(password, share.passwordHash);
  if (!valid) {
    return null;
  }

  return share;
}

async function preview(request: NextRequest, token: string, password: string) {
  try {
    if (!token || !password) {
      return NextResponse.json({ error: 'Token and password are required' }, { status: 400 });
    }

    const share = await verifySharePassword(token, password);
    if (!share) {
      return NextResponse.json({ error: 'Invalid token or password' }, { status: 403 });
    }

    const trip = await fetchTripWithDetails(share.tripId);
    if (!trip) {
      return NextResponse.json({ error: 'Trip not found' }, { status: 404 });
    }

    const userId = await getUserId(request);
    const view = formatTripResponse(trip, userId ?? '');

    return NextResponse.json({
      id: view.id, name: view.name, ownerName: view.ownerName, createdAt: view.createdAt, startDate: view.startDate,
      members: view.members.map(({ id, name, isSelf }) => ({ id, name, isSelf })),
      bills: view.bills.map(({ id, name, amount, currency, payerId, status, category }) =>
        ({ id, name, amount, currency, payerId, status, category })),
      readOnly: !userId,
      alreadyJoined: userId
        ? userId === trip.userId ||
          !!(await prisma.tripAccess.findUnique({
            where: { tripId_userId: { tripId: trip.id, userId } },
          }))
        : false,
    });
  } catch (error) {
    console.error('Get shared trip error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const { token, password, readOnly } = await request.json();
    if (readOnly) return preview(request, token, password);
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }


    if (!token || !password) {
      return NextResponse.json({ error: 'Token and password are required' }, { status: 400 });
    }

    const share = await verifySharePassword(token, password);
    if (!share) {
      return NextResponse.json({ error: 'Invalid token or password' }, { status: 403 });
    }

    if (share.trip.userId === userId) {
      return NextResponse.json({ error: 'Cannot join your own trip' }, { status: 400 });
    }

    const existing = await prisma.tripAccess.findUnique({
      where: { tripId_userId: { tripId: share.tripId, userId } },
    });

    if (existing) {
      return NextResponse.json({ tripId: share.tripId, message: 'Already joined' });
    }

    if (!await grantTripAccess(share.tripId, userId, share.passwordHash)) {
      return NextResponse.json({ error: 'Invitation expired' }, { status: 409 });
    }

    const trip = await fetchTripWithDetails(share.tripId);
    if (!trip) {
      return NextResponse.json({ error: 'Trip not found' }, { status: 404 });
    }

    return NextResponse.json({
      tripId: share.tripId,
      trip: formatTripResponse(trip, userId),
      message: 'Joined successfully',
    });
  } catch (error) {
    console.error('Join shared trip error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
