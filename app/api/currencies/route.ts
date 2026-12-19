import prisma from '@/lib/prisma';
import { getUserId } from '@/src/lib/jwt';
import { currencyList, WORLD_CURRENCIES } from '@/src/utils/currencies';

export async function GET(request: Request) {
	const id = await getUserId(request);
	if (!id) return new Response(null, { status: 401 });
	const user = await prisma.user.findUniqueOrThrow({ where: { id }, select: { currencies: true } });
	return Response.json({ selected: currencyList(user.currencies), available: WORLD_CURRENCIES });
}

export async function PATCH(request: Request) {
	const id = await getUserId(request);
	if (!id) return new Response(null, { status: 401 });
	const { code, add } = await request.json();
	if (!WORLD_CURRENCIES.includes(code) || typeof add !== 'boolean') return new Response(null, { status: 400 });
	const selected = await prisma.$transaction(async tx => {
		const user = await tx.user.update({ where: { id }, data: { updatedAt: new Date() }, select: { currencies: true } });
		const codes = new Set(currencyList(user.currencies));
		if (add) codes.add(code);
		else codes.delete(code);
		if (!codes.size) return null;
		await tx.user.update({ where: { id }, data: { currencies: [...codes] } });
		return [...codes];
	});
	return selected ? Response.json({ selected }) : new Response(null, { status: 400 });
}
