import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';
import { getTripAccess, formatTripMemberForViewer } from '@/lib/trip-access';
import type { Settlement } from '@/src/types';
import { writeBill } from '@/lib/bill-write';

async function canAccessBill(userId: string, billId: string) {
  const bill = await prisma.bill.findFirst({
    where: { id: billId },
    include: {
      owedFriends: { where: { isDeleted: false } },
      trip: {
        include: {
          members: {
            include: {
              friend: {
                select: { id: true, name: true, description: true, participationCount: true, isSelf: true, userId: true },
              },
            },
          },
        },
      },
    },
  });

  if (!bill || !bill.tripId) {
    return null;
  }

  const access = await getTripAccess(userId, bill.tripId);
  if (!access) {
    return null;
  }

  return bill;
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const bill = await canAccessBill(userId, id);
    if (!bill) {
      return NextResponse.json({ error: 'Bill not found' }, { status: 404 });
    }

    return NextResponse.json({
      ...bill,
      locked: (bill.trip?.settlements as Settlement[] | null)?.some(batch => batch.billIds.includes(id)) ?? false,
      latitude: bill.userId === userId ? bill.latitude : null,
      longitude: bill.userId === userId ? bill.longitude : null,
      createdById: bill.userId,
      tripMembers: bill.trip?.members.map((member) => formatTripMemberForViewer(member.friend, userId)) || [],
      trip: bill.trip
        ? {
            id: bill.trip.id,
            recordBillLocation: bill.trip.recordBillLocation && bill.userId === userId,
            members: bill.trip.members.map((member) => formatTripMemberForViewer(member.friend, userId)),
          }
        : null,
    });
  } catch (error) {
    console.error('Get bill error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return writeBill(request, (await params).id);
}

export const DELETE = PATCH;
