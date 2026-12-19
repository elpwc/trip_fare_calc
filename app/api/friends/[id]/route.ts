import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { name, description, isSelf } = await request.json();
    const { id: friendId } = await params;

    const friend = await prisma.friend.findFirst({
      where: { id: friendId, userId, isDeleted: false },
    });

    if (!friend) {
      return NextResponse.json({ error: 'Friend not found' }, { status: 404 });
    }

    const updatedFriend = await prisma.$transaction(async tx => {
      if (isSelf) {
        await tx.user.update({ where: { id: userId }, data: { updatedAt: new Date() } });
        await tx.friend.updateMany({ where: { userId, isSelf: true }, data: { isSelf: false } });
      }
      return tx.friend.update({ where: { id: friendId, userId, isDeleted: false }, data: { name, description, isSelf } });
    });

    return NextResponse.json(updatedFriend);
  } catch (error) {
    console.error('Update friend error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: friendId } = await params;

    const friend = await prisma.friend.findFirst({
      where: { id: friendId, userId, isDeleted: false },
    });

    if (!friend) {
      return NextResponse.json({ error: 'Friend not found' }, { status: 404 });
    }

    await prisma.friend.update({
      where: { id: friendId },
      data: { isDeleted: true },
    });

    return NextResponse.json({ message: 'Friend deleted' });
  } catch (error) {
    console.error('Delete friend error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
