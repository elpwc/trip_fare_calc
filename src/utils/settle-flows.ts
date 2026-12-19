import { convertBillAmount } from '@/src/utils/exchange';
import type { Bill, FlowItem, Trip } from '@/src/types';
import { buildBillShareRows, roundMoney } from '@/src/utils/bill-split';


export type SettledTransfer = {
	fromId: string;
	toId: string;
	amount: number;
};

type BuildSettleFlowsOptions = {
	bills: Bill[];
	memberNames: Map<string, string>;
	selectedCurrency: string;
	settledTransfers?: SettledTransfer[];
};

export type ShareEntryDetail = {
	billId: string;
	billName: string;
	billCurrency: string;
	payerId: string;
	payerName: string;
	owedId: string;
	owedName: string;
	shareAmount: number;
	convertedAmount: number;
	isSelfShare: boolean;
};

export type BillContributionDetail = {
	billId: string;
	billName: string;
	billAmount: number;
	billCurrency: string;
	payerId: string;
	payerName: string;
	entries: ShareEntryDetail[];
};

export type PairwiseDebtDetail = {
	fromId: string;
	fromName: string;
	toId: string;
	toName: string;
	amount: number;
	originalTotals: { currency: string; amount: number }[];
};

export type MemberBalanceDetail = {
	memberId: string;
	memberName: string;
	receivable: number;
	payable: number;
	netBalance: number;
};

export type SettledAdjustmentDetail = {
	fromId: string;
	fromName: string;
	toId: string;
	toName: string;
	amount: number;
};

export type MinimizeStepDetail = {
	stepIndex: number;
	fromId: string;
	fromName: string;
	toId: string;
	toName: string;
	amount: number;
	debtorRemaining: number;
	creditorRemaining: number;
};

export type SettleCalculationDetail = {
	selectedCurrency: string;
	billContributions: BillContributionDetail[];
	pairwiseDebts: PairwiseDebtDetail[];
	grossBalances: MemberBalanceDetail[];
	settledAdjustments: SettledAdjustmentDetail[];
	netBalances: MemberBalanceDetail[];
	minimizeSteps: MinimizeStepDetail[];
	rawPairwiseCount: number;
	finalTransferCount: number;
	flows: FlowItem[];
};

function getName(memberNames: Map<string, string>, memberId: string): string {
	return memberNames.get(memberId) || '?';
}

function applySettledTransfers(balances: Map<string, number>, settledTransfers: SettledTransfer[]) {
	for (const settled of settledTransfers) {
		const amount = roundMoney(settled.amount);
		if (amount <= 0) continue;
		balances.set(settled.fromId, roundMoney((balances.get(settled.fromId) ?? 0) + amount));
		balances.set(settled.toId, roundMoney((balances.get(settled.toId) ?? 0) - amount));
	}
}

type TransferDraft = {
	fromId: string;
	toId: string;
	amount: number;
};

function buildMemberBalances(
	balances: Map<string, number>,
	receivableByMember: Map<string, number>,
	payableByMember: Map<string, number>,
	memberNames: Map<string, string>,
): MemberBalanceDetail[] {
	const memberIds = new Set<string>([...balances.keys(), ...receivableByMember.keys(), ...payableByMember.keys()]);

	return [...memberIds]
		.map((memberId) => {
			const netBalance = roundMoney(balances.get(memberId) ?? 0);
			if (Math.abs(netBalance) <= 0 && (receivableByMember.get(memberId) ?? 0) === 0 && (payableByMember.get(memberId) ?? 0) === 0) {
				return null;
			}
			return {
				memberId,
				memberName: getName(memberNames, memberId),
				receivable: roundMoney(receivableByMember.get(memberId) ?? 0),
				payable: roundMoney(payableByMember.get(memberId) ?? 0),
				netBalance,
			};
		})
		.filter((entry): entry is MemberBalanceDetail => entry !== null)
		.sort((a, b) => b.netBalance - a.netBalance);
}

function buildPairwiseDebts(shareEntries: ShareEntryDetail[], memberNames: Map<string, string>): PairwiseDebtDetail[] {
	type PairBucket = { amount: number; correction: number; originalTotals: Record<string, number> };
	const pairMap = new Map<string, PairBucket>();

	for (const entry of shareEntries) {
		if (entry.isSelfShare || !entry.shareAmount) continue;
		const key = `${entry.owedId}|${entry.payerId}`;
		const bucket = pairMap.get(key) ?? { amount: 0, correction: 0, originalTotals: {} };
		const adjusted = entry.convertedAmount - bucket.correction;
		const total = bucket.amount + adjusted;
		bucket.correction = (total - bucket.amount) - adjusted;
		bucket.amount = total;
		bucket.originalTotals[entry.billCurrency] = roundMoney((bucket.originalTotals[entry.billCurrency] ?? 0) + entry.shareAmount);
		pairMap.set(key, bucket);
	}

	return [...pairMap.entries()]
		.map(([key, bucket]) => {
			const [fromId, toId] = key.split('|');
			return {
				fromId,
				fromName: getName(memberNames, fromId),
				toId,
				toName: getName(memberNames, toId),
				amount: roundMoney(bucket.amount),
				originalTotals: Object.entries(bucket.originalTotals).map(([currency, amount]) => ({ currency, amount })),
			};
		})
		.sort((a, b) => b.amount - a.amount);
}

function minimizeTransfersWithSteps(
	balances: Map<string, number>,
	memberNames: Map<string, string>,
): { transfers: TransferDraft[]; steps: MinimizeStepDetail[] } {
	type BalanceNode = { userId: string; balance: number };

	const creditors: BalanceNode[] = [];
	const debtors: BalanceNode[] = [];

	for (const [userId, balance] of balances) {
		const rounded = roundMoney(balance);
		if (Math.abs(rounded) <= 0) continue;
		if (rounded > 0) creditors.push({ userId, balance: rounded });
		else debtors.push({ userId, balance: rounded });
	}

	creditors.sort((a, b) => b.balance - a.balance);
	debtors.sort((a, b) => a.balance - b.balance);

	const transfers: TransferDraft[] = [];
	const steps: MinimizeStepDetail[] = [];
	let creditorIndex = 0;
	let debtorIndex = 0;
	let stepIndex = 0;

	while (creditorIndex < creditors.length && debtorIndex < debtors.length) {
		const match = debtors.findIndex((entry, index) => index >= debtorIndex && -entry.balance === creditors[creditorIndex].balance);
		if (match >= 0) [debtors[debtorIndex], debtors[match]] = [debtors[match], debtors[debtorIndex]];
		const creditor = creditors[creditorIndex];
		const debtor = debtors[debtorIndex];
		const amount = roundMoney(Math.min(creditor.balance, -debtor.balance));
		if (amount <= 0) break;

		stepIndex += 1;
		transfers.push({
			fromId: debtor.userId,
			toId: creditor.userId,
			amount,
		});

		creditor.balance = roundMoney(creditor.balance - amount);
		debtor.balance = roundMoney(debtor.balance + amount);

		steps.push({
			stepIndex,
			fromId: debtor.userId,
			fromName: getName(memberNames, debtor.userId),
			toId: creditor.userId,
			toName: getName(memberNames, creditor.userId),
			amount,
			debtorRemaining: Math.abs(debtor.balance) <= 0 ? 0 : roundMoney(-debtor.balance),
			creditorRemaining: Math.abs(creditor.balance) <= 0 ? 0 : roundMoney(creditor.balance),
		});

		if (Math.abs(creditor.balance) <= 0) creditorIndex += 1;
		if (Math.abs(debtor.balance) <= 0) debtorIndex += 1;
	}

	if (creditorIndex !== creditors.length || debtorIndex !== debtors.length) throw new Error('Unbalanced settlement');
	return { transfers, steps };
}

export function buildSettleCalculationDetail({
	bills,
	memberNames,
	selectedCurrency,
	settledTransfers = [],
}: BuildSettleFlowsOptions): SettleCalculationDetail {
	const grossBalancesMap = new Map<string, number>();
	const receivableByMember = new Map<string, number>();
	const payableByMember = new Map<string, number>();
	const billContributions: BillContributionDetail[] = [];
	const shareEntries: ShareEntryDetail[] = [];

	for (const bill of bills) {
		if (bill.status === 'SETTLED' || bill.status === 'UNPAID') continue;
		const billCurrency = bill.currency || 'CNY';
		const entries: ShareEntryDetail[] = [];

		for (const { owedId, payerId, shareAmount } of buildBillShareRows(bill)) {
			const convertedAmount = convertBillAmount(bill, shareAmount, selectedCurrency);
			const entry: ShareEntryDetail = {
				billId: bill.id,
				billName: bill.name || bill.description || bill.category || bill.id,
				billCurrency,
				payerId,
				payerName: getName(memberNames, payerId),
				owedId,
				owedName: getName(memberNames, owedId),
				shareAmount,
				convertedAmount,
				isSelfShare: owedId === payerId,
			};
			entries.push(entry);
			shareEntries.push(entry);

		}

		billContributions.push({
			billId: bill.id,
			billName: bill.name || bill.description || bill.category || bill.id,
			billAmount: bill.amount,
			billCurrency,
			payerId: bill.payerId,
			payerName: getName(memberNames, bill.payerId),
			entries,
		});
	}

	const pairwiseDebts = buildPairwiseDebts(shareEntries, memberNames);
	for (const { fromId, toId, amount } of pairwiseDebts) {
		if (!memberNames.has(fromId) || !memberNames.has(toId)) throw new Error('Missing participant');
		payableByMember.set(fromId, roundMoney((payableByMember.get(fromId) ?? 0) + amount));
		receivableByMember.set(toId, roundMoney((receivableByMember.get(toId) ?? 0) + amount));
		grossBalancesMap.set(fromId, roundMoney((grossBalancesMap.get(fromId) ?? 0) - amount));
		grossBalancesMap.set(toId, roundMoney((grossBalancesMap.get(toId) ?? 0) + amount));
	}
	const grossBalances = buildMemberBalances(grossBalancesMap, receivableByMember, payableByMember, memberNames);

	const netBalancesMap = new Map(grossBalancesMap);
	applySettledTransfers(netBalancesMap, settledTransfers);

	const settledAdjustments: SettledAdjustmentDetail[] = settledTransfers
		.filter((entry) => roundMoney(entry.amount) > 0)
		.map((entry) => ({
			fromId: entry.fromId,
			fromName: getName(memberNames, entry.fromId),
			toId: entry.toId,
			toName: getName(memberNames, entry.toId),
			amount: roundMoney(entry.amount),
		}));

	const netReceivable = new Map<string, number>();
	const netPayable = new Map<string, number>();
	for (const [id, balance] of netBalancesMap) {
		if (balance > 0) netReceivable.set(id, balance);
		else netPayable.set(id, -balance);
	}

	const netBalances = buildMemberBalances(netBalancesMap, netReceivable, netPayable, memberNames);
	const { transfers, steps } = minimizeTransfersWithSteps(netBalancesMap, memberNames);
	const createdAt = new Date().toISOString();

	const flows: FlowItem[] = transfers
		.map((transfer) => ({
			id: `${transfer.fromId}|${transfer.toId}`,
			fromId: transfer.fromId,
			toId: transfer.toId,
			fromName: getName(memberNames, transfer.fromId),
			toName: getName(memberNames, transfer.toId),
			amount: transfer.amount,
			currency: selectedCurrency,
			originalTotals: [],
			createdAt,
		}))
		.sort((a, b) => b.amount - a.amount);

	return {
		selectedCurrency,
		billContributions,
		pairwiseDebts,
		grossBalances,
		settledAdjustments,
		netBalances,
		minimizeSteps: steps,
		rawPairwiseCount: pairwiseDebts.length,
		finalTransferCount: flows.length,
		flows,
	};
}

export function ledgerState(trip: Trip) {
	const batches = trip.settlements ?? [];
	const active = batches.find(batch => !batch.complete);
	const closed = new Set(batches.filter(batch => batch.complete).flatMap(batch => batch.billIds));
	const eligible = trip.bills.filter(bill => !closed.has(bill.id) && bill.status !== 'UNPAID' && bill.status !== 'SETTLED');
	const bills = active ? eligible.filter(bill => active.billIds.includes(bill.id)) : eligible;
	return { active, closed, bills, deferred: eligible.length - bills.length };
}

export class CurrencyPrecisionError extends Error {}

export function calculateLedger(trip: Trip, selectedCurrency: string) {
	const { active, bills } = ledgerState(trip);
	if (active && (active.currency !== selectedCurrency || active.billIds.length !== bills.length)) {
		throw new Error('Settlement locked');
	}
	const detail = buildSettleCalculationDetail({
		bills, selectedCurrency, memberNames: new Map(trip.members.map(member => [member.id, member.name])),
		settledTransfers: active?.payments,
	});
	if (detail.pairwiseDebts.some(debt => debt.amount === 0)) throw new CurrencyPrecisionError();
	return detail;
}
