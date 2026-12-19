import type { Bill } from '@/src/types';

export function convertBillAmount(bill: Bill, amount: number, target: string) {
	const source = bill.currency || 'CNY';
	if (source === target) return amount;
	const rates = bill.recordedRate?.rates;
	if (!rates || ![rates[source], rates[target]].every(rate => Number.isFinite(rate) && rate > 0)) {
		throw new Error('Missing rate: ' + source + ' → ' + target);
	}
	const result = amount * rates[target] / rates[source];
	if (!Number.isFinite(result) || result > Number.MAX_SAFE_INTEGER / 100) throw new Error('Invalid conversion');
	return result;
}
