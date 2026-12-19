import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';
import { fetchTripWithDetails, formatTripResponse, getTripAccess } from '@/lib/trip-access';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userId = await getUserId(request);
  if (!userId) return new Response(null, { status: 401 });
  const { id } = await params;
  if (!await getTripAccess(userId, id)) return new Response(null, { status: 404 });
  const trip = await fetchTripWithDetails(id);
  return trip ? NextResponse.json(formatTripResponse(trip, userId)) : new Response(null, { status: 404 });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { name, description } = await request.json();
    const { id: tripId } = await params;

    const access = await getTripAccess(userId, tripId);
    if (!access) {
      return NextResponse.json({ error: 'Trip not found' }, { status: 404 });
    }

    if (name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 191)) {
      return NextResponse.json({ error: 'Invalid name' }, { status: 400 });
    }
    const updatedTrip = await prisma.trip.update({
      where: { id: tripId, isDeleted: false, OR: [{ userId }, { access: { some: { userId } } }] },
      data: {
        revision: { increment: 1 },
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
      },
    });

    return NextResponse.json(updatedTrip);
  } catch (error) {
    console.error('Update trip error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: tripId } = await params;
    const access = await getTripAccess(userId, tripId);

    if (!access) {
      return NextResponse.json({ error: 'Trip not found' }, { status: 404 });
    }

    if (access.isOwner) {
      await prisma.$transaction(async tx => {
        const trip = await tx.trip.update({
          where: { id: tripId, isDeleted: false },
          data: { isDeleted: true, revision: { increment: 1 } },
          select: { members: { where: { isDeleted: false }, select: { friendId: true } } },
        });
        await tx.friend.updateMany({
          where: { id: { in: trip.members.map(member => member.friendId) }, participationCount: { gt: 0 } },
          data: { participationCount: { decrement: 1 } },
        });
      });
      return NextResponse.json({ message: 'Trip deleted' });
    }

    await prisma.$transaction([
      prisma.trip.update({ where: { id: tripId }, data: { revision: { increment: 1 } } }),
      prisma.tripAccess.delete({ where: { tripId_userId: { tripId, userId } } }),
    ]);

    return NextResponse.json({ message: 'Trip removed from list' });
  } catch (error) {
    console.error('Delete trip error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
