'use client';

import { Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import AppShell from '@/src/components/layout/AppShell';
import { getAuthHeaders } from '@/src/utils/auth';
import { useTripRealtime } from '@/src/utils/use-trip-realtime';
import { useAuth } from '@/src/utils/auth-provider';
import { sessionFetch } from '@/src/utils/session-fetch';
import { apiPath } from '@/src/config/paths';
import { currencyTotals, formatAmount } from '@/src/utils/currencies';
import { loadCurrencies } from '@/src/components/CurrencyPicker';
import SettleSpendingChart from '@/src/components/settle/SettleSpendingChart';
import SettleCalculationModal from '@/src/components/settle/SettleCalculationModal';
import { buildNestedChartData, type ChartDimension } from '@/src/utils/settle-chart';
import { calculateLedger, CurrencyPrecisionError, ledgerState } from '@/src/utils/settle-flows';
import { buildBillShareRows } from '@/src/utils/bill-split';
import { convertBillAmount } from '@/src/utils/exchange';
import type { Trip, FlowItem } from '@/src/types';
import { usePreferences } from '@/src/utils/preferences-provider';

function SettlePageContent() {
	const router = useRouter();
	const tripId = useSearchParams().get('tripId');
	const { user } = useAuth();
	const { t, locale } = usePreferences();
	const [trip, setTrip] = useState<Trip>();
	const [favorites, setFavorites] = useState<string[]>([]);
	const [chosen, setChosen] = useState('');
	const [failure, setFailure] = useState(false);
	const [legacy, setLegacy] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState('');
	const [outer, setOuter] = useState<ChartDimension>('owed');
	const [inner, setInner] = useState<ChartDimension>('status');
	const [details, setDetails] = useState(false);
	const latest = useRef<AbortController | null>(null);
	const path = '/api/trips/' + tripId;

	const reload = useCallback(async () => {
		latest.current?.abort();
		const controller = new AbortController();
		latest.current = controller;
		try {
			const response = await sessionFetch(apiPath(path), { headers: getAuthHeaders(), cache: 'no-store', signal: controller.signal });
			if (!response.ok) throw new Error();
			const next: Trip = await response.json();
			if (!controller.signal.aborted) {
				setTrip(current => current?.id === next.id && current?.revision === next.revision ? current : next);
				setFailure(false);
				const saved = localStorage.getItem('settle-history-' + next.id);
				setLegacy(!!saved && saved !== '[]');
			}
		} catch {
			if (!controller.signal.aborted) setFailure(true);
		}
	}, [path]);

	const stopReload = useEffectEvent(() => latest.current?.abort());
	const initialLoad = useEffectEvent(() => {
		void reload();
	});
	useEffect(() => {
		if (!tripId) return;
		let active = true;
		queueMicrotask(() => {
			if (active) initialLoad();
		});
		void loadCurrencies().then(data => {
			if (active) setFavorites(data.selected);
		}).catch(() => {
			if (active) {
				setFavorites(['CNY']);
				setMessage(t('currency.failed'));
			}
		});
		const timer = setInterval(reload, 60000);
		window.addEventListener('focus', reload);
		return () => {
			active = false;
			stopReload();
			clearInterval(timer);
			window.removeEventListener('focus', reload);
		};
	}, [reload, tripId, t]);


	useTripRealtime({ tripId, userId: user?.id, onRefresh: reload, onRemoteEvent: () => undefined });

	const state = useMemo(() => trip && ledgerState(trip), [trip]);
	const currency = state?.active?.currency || chosen || favorites[0] || 'CNY';
	const calculation = useMemo(() => {
		if (!trip || !state) return null;
		const missing = [];
		const invalid = [];
		const members = new Set(trip.members.map(member => member.id));
		for (const bill of state.bills) {
			try {
				if (buildBillShareRows(bill).some(row => !members.has(row.owedId) || !members.has(row.payerId))) throw new Error();
			} catch {
				invalid.push(bill);
				continue;
			}
			try {
				convertBillAmount(bill, bill.amount, currency);
			} catch {
				missing.push(bill);
			}
		}
		try {
			return { invalid, missing, detail: invalid.length || missing.length ? null : calculateLedger(trip, currency) };
		} catch (error) {
			if (error instanceof CurrencyPrecisionError) return { invalid, missing, detail: null, tooSmall: true };
			return { invalid: state.bills, missing, detail: null };
		}
	}, [trip, state, currency]);

	const slices = useMemo(() => {
		if (!trip || !state) return null;
		try {
			return buildNestedChartData(trip, outer, inner, currency, {
				t, memberNames: new Map(), memberOrder: new Map(), dateLocale: locale, closed: state.closed, inProgress: new Set(state.active?.billIds ?? []),
			});
		} catch {
			return null;
		}
	}, [trip, state, outer, inner, currency, t, locale]);

	const back = <button className="app-toolbar-chip" onClick={() => router.push(tripId ? '/?tripId=' + encodeURIComponent(tripId) : '/')}>{t('settle.backToBills')}</button>;
	if (!tripId || failure) return <AppShell tight>{back}<p role="alert">{t('settle.fetchTripFailed')}</p>
		<button onClick={reload}>{t('account.retry')}</button></AppShell>;
	if (!favorites.length || !trip || trip.id !== tripId || !state || !calculation) return <AppShell tight>{t('settle.loading')}</AppShell>;

	const { detail, missing, invalid } = calculation;
	const codes = new Set([...favorites, currency, ...trip.bills.map(bill => bill.currency || 'CNY'), 'CNY', 'USD']);
	const payments = (trip.settlements ?? []).flatMap(batch => batch.payments).reverse();
	const revision = trip.revision;

	async function submit(action: 'rates' | 'settlements', data: object) {
		if (busy) return;
		setBusy(true);
		setMessage('');
		try {
			const response = await sessionFetch(apiPath(path + '/' + action), {
				method: 'POST', headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
				body: JSON.stringify({ revision, currency, ...data }),
			});
			if (!response.ok) setMessage(t(response.status === 422 ? 'settle.ratesFailed' : 'bills.conflict'));
		} catch {
			setMessage(t('auth.error.network'));
		} finally {
			await reload();
			setBusy(false);
		}
	}

	function transfer(item: FlowItem, undo = false, amount = item.amount) {
		const action = t(undo ? 'ledger.undo' : amount < item.amount ? 'ledger.partial' : 'settle.settleAction');
		if (!confirm(action + ' · ' + item.fromName + ' → ' + item.toName + ' · ' + formatAmount(amount, item.currency) + '?')) return;
		void submit('settlements', undo ? { undo: item.id } : { flowId: item.id, amount });
	}

	return (
		<AppShell tight>
			<header className="mb-3 flex flex-wrap items-center justify-between gap-2">
				{back}
				<button className="app-toolbar-chip" onClick={reload}>{t('ledger.refresh')}</button>
				<h1 className="settings-display w-full break-words text-2xl">{trip.name}</h1>
				<label>{t('settle.receipt', { currency })}
					<select value={currency} disabled={busy || !!state.active} onChange={event => setChosen(event.target.value)} className="settings-input ml-2 w-auto">
						{Array.from(codes, code => <option key={code}>{code}</option>)}
					</select>
				</label>
			</header>
			{legacy && <p role="alert" className="mb-3 text-app-danger">{t('ledger.legacy')}</p>}
			{state.active && <p className="mb-3">{t('ledger.deferred', { count: state.deferred })}</p>}
			{message && <p className="text-app-danger" role="alert">{message}</p>}
			{calculation.tooSmall && <p role="alert">{t('ledger.tooSmall')}</p>}
			{invalid.length > 0 && <p role="alert">{t('ledger.review')}</p>}
			{missing.length > 0 && <p role="alert">{t('ledger.missing')}</p>}
			{[...invalid, ...missing].map(bill => (
				<div key={bill.id} className="app-panel mb-2 flex flex-wrap gap-2 p-3">
					<button className="underline" onClick={() => router.push('/bills/' + bill.id + '/edit')}>{bill.name || bill.category} · {formatAmount(bill.amount, bill.currency || 'CNY')}</button>
					{missing.includes(bill) && currency !== 'CNY' && !bill.recordedRate?.rates[currency] &&
						(!bill.currency || bill.currency === 'CNY' || bill.recordedRate?.rates[bill.currency]) && (
						<form key={currency} onSubmit={event => {
							event.preventDefault();
							const manualRate = Number(new FormData(event.currentTarget).get('manualRate'));
							void submit('rates', { billId: bill.id, target: currency, manualRate });
						}}>
							<label>{t('bills.manual')} · 1 {currency} =
								<input type="number" className="settings-input" name="manualRate" required min="0.0000000001" max="10000000000" step="any" /> CNY
							</label>
							<button disabled={busy} className="app-toolbar-chip">{t('common.save')}</button>
						</form>
					)}
					{missing.includes(bill) && <button className="app-toolbar-chip" disabled={busy}
						onClick={() => submit('rates', { billId: bill.id, target: currency })}>{t('ledger.backfill')}</button>}
				</div>
			))}
			<div className="app-summary-strip mb-3">
				<span>{t('settle.openTotal')} <strong>{detail ? formatAmount(detail.flows.reduce((sum, item) => sum + item.amount, 0), currency) : '—'}</strong></span>
				<span>{t('settle.settledTotal')} <strong>{currencyTotals(payments)}</strong></span>
			</div>
			{detail && <section className="app-panel app-settle-results-panel mb-3">
				<div className="app-settle-results-head flex-wrap">
					<div><strong>{t('settle.results')}</strong><p className="text-xs">{t('settle.excludeSettled')}</p></div>
					<button type="button" className="app-btn-compact p-2" onClick={() => setDetails(true)}>{t('settle.detail.button')}</button>
				</div>
				{!detail.flows.length && <p className="p-4">{t('settle.noFlows')}</p>}
				{detail.flows.map(item => (
					<div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-dashed p-3">
						<div className="min-w-0 break-all">
							<strong>{item.fromName} → {item.toName}</strong>
							<p className="app-amount">{formatAmount(item.amount, currency)}</p>
						</div>
						<button disabled={busy} onClick={() => transfer(item)} className="settings-btn-primary min-h-11 px-4">{t('settle.settleAction')}</button>
						{item.amount > 0.01 && <details key={revision + currency} className="w-full">
							<summary className="cursor-pointer py-2 text-sm underline">{t('ledger.partial')}</summary>
							<form className="flex flex-wrap items-end gap-2" onSubmit={event => {
								event.preventDefault();
								transfer(item, false, Number(new FormData(event.currentTarget).get('paid')));
							}}>
								<label className="min-w-0 flex-1">{currency}
									<input className="settings-input" type="number" name="paid" step="0.01" min="0.01"
										max={(item.amount - 0.01).toFixed(2)} required />
								</label>
								<button className="app-toolbar-chip min-h-11" disabled={busy}>{t('common.save')}</button>
							</form>
						</details>}
					</div>
				))}
				<details className="p-3 text-sm">
					<summary>{t('bills.recorded')}</summary>
					{state.bills.map(bill => <p key={bill.id} className="mt-2 break-words">
						{bill.name || bill.category} · 1 {bill.currency} = {Number(convertBillAmount(bill, 1, currency).toPrecision(7))} {currency}
						{' · '}{bill.recordedRate?.source} {bill.recordedRate?.dates[bill.currency || 'CNY']} / {bill.recordedRate?.dates[currency]}
					</p>)}
				</details>
			</section>}
			<section className="app-panel mb-3 p-3">
				<h2 className="font-bold">{t('settle.settledSection')} · {payments.length}</h2>
				{payments.map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-dashed py-2">
					<div className="break-all">{item.fromName} → {item.toName} · {formatAmount(item.amount, item.currency)}
						<p className="text-xs">{new Date(item.settledAt).toLocaleString(locale)}</p>
					</div>
					{(trip.isOwner || item.actor === user?.id) && (!state.active || state.active.payments.includes(item)) &&
						<button className="settings-btn-ghost min-h-11 px-3" disabled={busy} onClick={() => transfer(item, true)}>{t('ledger.undo')}</button>}
				</div>)}
			</section>
			{slices ? <SettleSpendingChart slices={slices} outerDim={outer} innerDim={inner} onOuterDimChange={setOuter}
				onInnerDimChange={setInner} currency={currency} /> : <p>{t('ledger.chartUnavailable')}</p>}
			<SettleCalculationModal isOpen={details && !!detail} onClose={() => setDetails(false)} detail={detail} />
		</AppShell>
	);
}

export default function SettlePage() {
	return <Suspense><SettlePageContent /></Suspense>;
}
