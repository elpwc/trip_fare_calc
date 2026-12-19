import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';
import { getTripAccess } from '@/lib/trip-access';
import { recordRates } from '@/lib/recorded-rate';
import type { RecordedRate, Settlement } from '@/src/types';
import { WORLD_CURRENCIES } from '@/src/utils/currencies';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
	const { id } = await params;
	const userId = await getUserId(request);
	if (!userId) return new Response(null, { status: 401 });
	if (!await getTripAccess(userId, id)) return new Response(null, { status: 404 });
	const { billId, target, revision, manualRate } = await request.json();
	if (!WORLD_CURRENCIES.includes(target) || typeof billId !== 'string') return new Response(null, { status: 400 });
	const bill = await prisma.bill.findFirst({ where: { id: billId, tripId: id, isDeleted: false }, include: { trip: true } });
	if (!bill?.trip || bill.trip.revision !== revision ||
		(bill.trip.settlements as Settlement[] | null)?.some(group => group.billIds.includes(billId))) {
		return new Response(null, { status: 409 });
	}
	const existing = bill.recordedRate as RecordedRate | null;
	if (existing?.rates[target] && existing.rates[bill.currency]) return new Response(null, { status: 409 });
	if (manualRate !== undefined && (target === 'CNY' || !Number.isFinite(manualRate) ||
		manualRate < 1e-10 || manualRate > 1e10 || existing?.rates[target])) return new Response(null, { status: 400 });
	const snapshot = await recordRates(manualRate ? target : existing?.rates[bill.currency] ? 'CNY' : bill.currency,
		bill.createdAt, manualRate).catch(() => null);
	if (!snapshot?.rates[target] || (!existing?.rates[bill.currency] && !snapshot.rates[bill.currency])) return new Response(null, { status: 422 });
	const recordedRate = {
		...snapshot, source: manualRate || existing?.source === 'manual' ? 'manual' : snapshot.source,
		rates: { ...snapshot.rates, ...existing?.rates }, dates: { ...snapshot.dates, ...existing?.dates },
	};
	const ok = await prisma.$transaction(async tx => {
		const result = await tx.trip.updateMany({
			where: { id, revision, isDeleted: false, OR: [{ userId }, { access: { some: { userId } } }] },
			data: { revision: { increment: 1 } },
		});
		if (!result.count) return false;
		await tx.bill.update({ where: { id: billId }, data: { recordedRate, version: { increment: 1 } } });
		return true;
	});
	return new Response(null, { status: ok ? 204 : 409 });
}
