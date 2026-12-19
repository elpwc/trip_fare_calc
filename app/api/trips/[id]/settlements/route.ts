import { getUserId } from '@/src/lib/jwt';
import { WORLD_CURRENCIES } from '@/src/utils/currencies';
import { validMoney } from '@/src/utils/bill-split';
import { calculateLedger, ledgerState } from '@/src/utils/settle-flows';
import type { Settlement, Trip } from '@/src/types';
import { getTripAccess, fetchTripWithDetails, formatTripResponse } from '@/lib/trip-access';
import prisma from '@/lib/prisma';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const userId = await getUserId(request);
	if (!userId) return new Response(null, { status: 401 });
	const access = await getTripAccess(userId, id);
	if (!access) return new Response(null, { status: 404 });
	const { revision, currency, flowId, amount, undo } = await request.json();
	const conflict = () => new Response(null, { status: 409 });
	const details = await fetchTripWithDetails(id);
	if (!details || revision !== details.revision) return conflict();
	const trip = JSON.parse(JSON.stringify(formatTripResponse(details, userId))) as Trip;
	const { active, bills } = ledgerState(trip);
	const batches = trip.settlements ?? [];
	if (undo) {
		const batch = batches.find(item => item.payments.some(payment => payment.id === undo));
		if (!batch || (active && batch !== active)) return conflict();
		const payment = batch.payments.find(item => item.id === undo);
		if (!access.isOwner && payment?.actor !== userId) return new Response(null, { status: 403 });
		batch.payments = batch.payments.filter(item => item.id !== undo);
		batch.complete = false;
		if (!batch.payments.length) batches.splice(batches.indexOf(batch), 1);
	} else {
		if (!WORLD_CURRENCIES.includes(currency)) return conflict();
		try {
			const result = calculateLedger(trip, currency);
			const payment = result.flows.find(flow => flow.id === flowId);
			if (!payment || !validMoney(amount) || amount <= 0 || amount > payment.amount) return conflict();
			const batch: Settlement = active ?? {
				id: crypto.randomUUID(), currency, billIds: bills.map(bill => bill.id), payments: [], complete: false,
			};
			if (!active) batches.push(batch);
			batch.payments.push({ ...payment, amount, id: crypto.randomUUID(), settledAt: new Date().toISOString(), actor: userId });
			batch.complete = result.flows.length === 1 && amount === payment.amount;
		} catch {
			return conflict();
		}
	}
	const saved = await prisma.trip.updateMany({
		where: { id, revision, isDeleted: false, OR: [{ userId }, { access: { some: { userId } } }] },
		data: { settlements: batches, revision: { increment: 1 } },
	});
	return saved.count ? Response.json({ revision: revision + 1 }) : conflict();
}
