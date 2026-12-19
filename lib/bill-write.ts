import { Prisma, type Bill } from '@prisma/client';
import { getUserId } from '@/src/lib/jwt';
import { isSharesBalanced, resetAllToAa, validMoney, type OwedShareInput } from '@/src/utils/bill-split';
import { WORLD_CURRENCIES } from '@/src/utils/currencies';
import type { RecordedRate, Settlement } from '@/src/types';
import { getTripAccess } from './trip-access';
import { recordRates } from './recorded-rate';
import { notifyTripBillChange } from './trip-realtime';
import prisma from './prisma';

class BillError extends Error {
	constructor(message: string, readonly status = 400) { super(message); }
}

function check(condition: unknown, message: string, status = 400): asserts condition {
	if (!condition) throw new BillError(message, status);
}

function fields(input: Partial<Bill>, location: boolean) {
	const { payerId, amount, category, currency = 'CNY', paymentMethod = 'Cash', name = '', description = '', status } = input;
	check(validMoney(amount) && amount > 0 && amount < 1e12, 'Invalid amount');
	check(payerId && category && [payerId, category, paymentMethod, name, description ?? ''].every(value =>
		typeof value === 'string' && value.length <= 191), 'Invalid bill fields');
	check(status && ['UNPAID', 'UNRETURNED', 'SETTLED'].includes(status), 'Invalid status');
	check(WORLD_CURRENCIES.includes(currency), 'Invalid currency');
	const latitude = location ? input.latitude ?? null : null;
	const longitude = location ? input.longitude ?? null : null;
	check((latitude === null && longitude === null) ||
		(typeof latitude === 'number' && Math.abs(latitude) <= 90 && typeof longitude === 'number' && Math.abs(longitude) <= 180),
		'Invalid location');
	return { payerId, amount, category, currency, paymentMethod, name, description, status, latitude, longitude };
}

function normalizeShares(amount: number, input: unknown, ids: unknown): OwedShareInput[] {
	if (input === undefined && Array.isArray(ids)) input = resetAllToAa(amount, ids);
	check(Array.isArray(input) && input.length > 0, 'Choose at least one participant');
	const shares = input.map(entry => {
		check(entry && typeof entry.friendId === 'string' && validMoney(entry.shareAmount), 'Invalid share');
		return { friendId: entry.friendId, shareAmount: entry.shareAmount, isCustomShare: !!entry.isCustomShare };
	});
	check(new Set(shares.map(entry => entry.friendId)).size === shares.length, 'Duplicate participant');
	check(isSharesBalanced(amount, shares), 'Shares must match total');
	return shares;
}

export async function writeBill(request: Request, id?: string) {
	try {
		const userId = await getUserId(request);
		check(userId, 'Unauthorized', 401);
		const body = await request.json();
		const previous = id ? await prisma.bill.findUnique({
			where: { id }, include: { owedFriends: { where: { isDeleted: false } } },
		}) : null;
		check(!id || previous, 'Bill not found', 404);
		const tripId: string = previous ? previous.tripId! : body.tripId;
		check(typeof tripId === 'string' && tripId && await getTripAccess(userId, tripId), 'Trip not found', 404);
		const trip = await prisma.trip.findUniqueOrThrow({ where: { id: tripId } });
		const requestId = id ? undefined : body.requestId;
		if (!previous) {
			check(typeof requestId === 'string' && /^[\w-]{8,100}$/.test(requestId), 'Missing request ID');
			const existing = await prisma.bill.findUnique({ where: { requestId } });
			if (existing) {
				check(existing.userId === userId && existing.tripId === tripId, 'Conflict', 409);
				return Response.json(existing);
			}
		} else {
			check(previous.version === body.version && previous.isDeleted === (body.restore === true), 'Conflict', 409);
			const locked = (trip.settlements as Settlement[] | null)?.some(batch => batch.billIds.includes(previous.id));
			check(!locked, 'Settlement locked', 409);
		}

		const voiding = request.method === 'DELETE';
		const data = voiding ? null : fields({ ...previous, ...body }, trip.recordBillLocation);
		if (data && previous && previous.userId !== userId) {
			data.latitude = previous.latitude;
			data.longitude = previous.longitude;
		}
		const shares = data ? normalizeShares(data.amount,
			body.owedShares ?? (body.owedFriendIds === undefined ? previous?.owedFriends : undefined), body.owedFriendIds) : [];
		let recordedRate: RecordedRate | undefined;
		if (data) {
			const ids = new Set([data.payerId, ...shares.map(item => item.friendId)]);
			const count = await prisma.tripMember.count({ where: { tripId, friendId: { in: [...ids] }, isDeleted: false } });
			check(count === ids.size, 'Participant is not a trip member');
			const manual = body.manualRate;
			check(manual === undefined || (Number.isFinite(manual) && manual > 0 && manual <= 1e10 && manual >= 1e-10 && data.currency !== 'CNY'), 'Invalid rate');
			const saved = previous?.recordedRate as RecordedRate | null;
			if (!saved || !saved.rates[data.currency] || manual !== undefined) {
				try {
					const snapshot = await recordRates(data.currency, previous?.createdAt, manual);
					recordedRate = saved ? {
						...saved, source: manual ? 'manual' : saved.source,
						rates: { ...snapshot.rates, ...saved.rates, [data.currency]: snapshot.rates[data.currency] },
						dates: { ...snapshot.dates, ...saved.dates, [data.currency]: snapshot.dates[data.currency] },
					} : snapshot;
				} catch {
					throw new BillError('Rate unavailable', 422);
				}
			}
		}
		const result = await prisma.$transaction(async tx => {
			const changed = await tx.trip.updateMany({
				where: { id: tripId, revision: trip.revision, isDeleted: false, OR: [{ userId }, { access: { some: { userId } } }] },
				data: { revision: { increment: 1 } },
			});
			check(changed.count, 'Conflict', 409);
			const include = { owedFriends: { where: { isDeleted: false } } };
			if (previous) {
				return tx.bill.update({
					where: { id: previous.id, version: previous.version },
					data: {
						...data, recordedRate, version: { increment: 1 }, isDeleted: voiding,
						owedFriends: voiding ? undefined : { deleteMany: {}, create: shares },
					}, include,
				});
			}
			check(data, 'Missing bill');
			return tx.bill.create({
				data: { ...data, recordedRate, userId, tripId, requestId, owedFriends: { create: shares } }, include,
			});
		});
		void notifyTripBillChange({
			type: previous ? 'bill:updated' : 'bill:created', tripId, billId: result.id,
			actorUserId: userId, billName: result.name, amount: result.amount, currency: result.currency,
		}).catch(console.error);
		return Response.json(result);
	} catch (error) {
		if (error instanceof BillError) return Response.json({ error: error.message }, { status: error.status });
		if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025', 'P2034'].includes(error.code)) {
			return Response.json({ error: 'Conflict' }, { status: 409 });
		}
		if (error instanceof SyntaxError) return Response.json({ error: 'Invalid JSON' }, { status: 400 });
		console.error('Bill write failed', error);
		return Response.json({ error: 'Internal server error' }, { status: 500 });
	}
}
