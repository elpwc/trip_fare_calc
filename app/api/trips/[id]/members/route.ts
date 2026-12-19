import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';
import { getTripAccess } from '@/lib/trip-access';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const userId = await getUserId(request);
	if (!userId) return new Response(null, { status: 401 });
	const { id: tripId } = await params;
	if (!await getTripAccess(userId, tripId)) return new Response(null, { status: 404 });
	const { friendId, friendIds = [friendId] } = await request.json();
	if (!Array.isArray(friendIds) || !friendIds.length || friendIds.some(id => typeof id !== 'string' || !id) ||
		new Set(friendIds).size !== friendIds.length) return new Response(null, { status: 400 });
	try {
		const result = await prisma.$transaction(async tx => {
			await tx.trip.update({
				where: { id: tripId, isDeleted: false, OR: [{ userId }, { access: { some: { userId } } }] },
				data: { revision: { increment: 1 } },
			});
			if (request.method === 'DELETE') {
				if (friendIds.length !== 1 || !friendId || friendIds[0] !== friendId) throw new Error();
				const used = await tx.bill.count({
					where: { tripId, isDeleted: false, OR: [{ payerId: friendId }, { owedFriends: { some: { friendId, isDeleted: false } } }] },
				});
				if (used) throw new Error();
				await tx.tripMember.delete({ where: { tripId_friendId: { tripId, friendId } } });
				await tx.friend.updateMany({ where: { id: friendId, participationCount: { gt: 0 } }, data: { participationCount: { decrement: 1 } } });
				return { removed: true };
			}
			const updated = await tx.friend.updateMany({
				where: { id: { in: friendIds }, userId, isDeleted: false },
				data: { participationCount: { increment: 1 } },
			});
			if (updated.count !== friendIds.length) throw new Error();
			return tx.tripMember.createMany({ data: friendIds.map(friendId => ({ friendId, tripId })) });
		});
		return Response.json(result);
	} catch {
		return Response.json({ error: 'Member conflict' }, { status: 409 });
	}
}

export const DELETE = POST;
