import type { Bill, BillOwed } from '@/src/types';

export type OwedShareInput = {
	friendId: string;
	shareAmount: number;
	isCustomShare: boolean;
};

export function cents(value: number): number {
	return Math.sign(value) * Math.round((Math.abs(value) + Number.EPSILON) * 100);
}

export function validMoney(value: unknown): value is number {
	return typeof value === 'number' && value >= 0 && Number.isSafeInteger(cents(value)) && cents(value) / 100 === value;
}

export function roundMoney(value: number): number {
	return cents(value) / 100;
}

export function splitEvenly(total: number, count: number): number[] {
	if (!Number.isInteger(count) || count <= 0) return [];
	const units = cents(total);
	const base = Math.floor(units / count);
	const remainder = units % count;
	return Array.from({ length: count }, (_, index) => (base + Number(index < remainder)) / 100);
}

export function recalculateAaShares(total: number, shares: OwedShareInput[]): OwedShareInput[] {
	if (shares.length === 0) return [];

	const safeTotal = roundMoney(Math.max(0, total));
	const customTotal = roundMoney(shares.filter((entry) => entry.isCustomShare).reduce((sum, entry) => sum + entry.shareAmount, 0));
	const aaEntries = shares.filter((entry) => !entry.isCustomShare);
	const remaining = roundMoney(Math.max(0, safeTotal - customTotal));
	const aaAmounts = splitEvenly(remaining, aaEntries.length);
	let aaIndex = 0;

	return shares.map((entry) => {
		if (entry.isCustomShare) return { ...entry, shareAmount: roundMoney(entry.shareAmount) };
		const shareAmount = aaAmounts[aaIndex] ?? 0;
		aaIndex += 1;
		return { ...entry, shareAmount, isCustomShare: false };
	});
}

export function resetAllToAa(total: number, friendIds: string[]): OwedShareInput[] {
	const amounts = splitEvenly(roundMoney(Math.max(0, total)), friendIds.length);
	return friendIds.map((friendId, index) => ({
		friendId,
		shareAmount: amounts[index] ?? 0,
		isCustomShare: false,
	}));
}

export function sharesTotal(shares: Pick<OwedShareInput, 'shareAmount'>[]): number {
	return shares.reduce((sum, entry) => sum + cents(entry.shareAmount), 0) / 100;
}

export function isSharesBalanced(total: number, shares: Pick<OwedShareInput, 'shareAmount'>[]): boolean {
	return validMoney(total) && shares.every(entry => validMoney(entry.shareAmount)) && sharesTotal(shares) === total;
}

export function storedShares(bill: Pick<Bill, 'amount' | 'owedFriends'>) {
	const shares = bill.owedFriends.map(entry => ({
		friendId: entry.friendId,
		shareAmount: entry.shareAmount ?? 0,
		isCustomShare: !!entry.isCustomShare,
	}));
	if (!shares.length || !validMoney(bill.amount) || !bill.amount) throw new Error('Invalid bill');
	if (isSharesBalanced(bill.amount, shares)) return shares;
	const legacy = roundMoney(bill.amount / shares.length);
	if (shares.every(item => !item.isCustomShare && item.shareAmount === 0) ||
		shares.every(item => !item.isCustomShare && item.shareAmount === legacy)) {
		return resetAllToAa(bill.amount, shares.map(item => item.friendId));
	}
	throw new Error('Unbalanced bill');
}

export function getOwedShareAmount(bill: Pick<Bill, 'amount' | 'owedFriends'>, owed: BillOwed): number {
	return storedShares(bill).find(item => item.friendId === owed.friendId)?.shareAmount ?? 0;
}

export function buildBillShareRows(bill: Bill) {
	if (bill.status === 'SETTLED' || bill.status === 'UNPAID') return [];
	if (bill.status !== 'UNRETURNED') throw new Error('Review partially returned bill');
	return storedShares(bill).map(owed => ({
		owedId: owed.friendId, payerId: bill.payerId, shareAmount: owed.shareAmount,
	}));
}
