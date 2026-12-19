import type { RecordedRate } from '@/src/types';
import { WORLD_CURRENCIES } from '@/src/utils/currencies';

export async function recordRates(currency: string, createdAt?: Date, manual?: number): Promise<RecordedRate> {
	const recordedAt = (createdAt ?? new Date()).toISOString();
	const day = recordedAt.slice(0, 10);
	const rates: Record<string, number> = { CNY: 1 };
	const dates: Record<string, string> = { CNY: day };
	const url = new URL('https://api.frankfurter.dev/v2/rates?base=CNY');
	if (createdAt) url.searchParams.set('date', day);
	try {
		const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
		if (!response.ok) throw new Error('Rates unavailable');
		const rows = await response.json();
		if (!Array.isArray(rows)) throw new Error('Invalid rates');
		for (const { base, quote, rate, date } of rows) {
			if (base !== 'CNY' || quote === base || !WORLD_CURRENCIES.includes(quote)) continue;
			if (!Number.isFinite(rate) || rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date > day) continue;
			rates[quote] = rate;
			dates[quote] = date;
		}
	} catch {
		if (createdAt && !manual) throw new Error('Historical rates unavailable');
	}
	if (manual && currency !== 'CNY') {
		rates[currency] = 1 / manual;
		dates[currency] = day;
	}
	if (!rates[currency]) throw new Error('Missing bill rate');
	return { base: 'CNY', rates, dates, recordedAt, source: manual ? 'manual' : Object.keys(rates).length > 1 ? 'frankfurter.dev' : 'CNY' };
}
