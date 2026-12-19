'use client';

import { useRef, useState } from 'react';
import { Modal } from './Modal';
import { usePreferences } from '@/src/utils/preferences-provider';
import { sessionFetch } from '@/src/utils/session-fetch';
import { apiPath } from '@/src/config/paths';
import { getAuthHeaders } from '@/src/utils/auth';

export type CurrencyOptions = { selected: string[]; available: string[] };

export async function loadCurrencies(): Promise<CurrencyOptions> {
	const result = await sessionFetch(apiPath('/api/currencies'), { headers: getAuthHeaders(), cache: 'no-store' });
	if (!result.ok) throw new Error('Currency preferences unavailable');
	return result.json();
}

type Props = {
	options: CurrencyOptions;
	current: string;
	onSelect: (code: string) => void;
	onUpdate: (options: CurrencyOptions) => void;
	onClose: () => void;
};

export default function CurrencyPicker({ options, current, onSelect, onUpdate, onClose }: Props) {
	const { t, locale } = usePreferences();
	const search = useRef<HTMLInputElement>(null);
	const [query, setQuery] = useState('');
	const [saving, setSaving] = useState(false);
	const [failed, setFailed] = useState(false);
	const labels = new Intl.DisplayNames([locale], { type: 'currency' });
	const label = (code: string) => code + ' · ' + labels.of(code);
	const matches = options.available.filter(code => !options.selected.includes(code) &&
		label(code).toLowerCase().includes(query.trim().toLowerCase()));

	async function update(code: string, add: boolean) {
		search.current?.focus({ preventScroll: true });
		setSaving(true);
		setFailed(false);
		try {
			const result = await sessionFetch(apiPath('/api/currencies'), {
				method: 'PATCH',
				headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
				body: JSON.stringify({ code, add }),
			});
			if (!result.ok) throw new Error();
			const { selected } = await result.json();
			onUpdate({ ...options, selected });
			setQuery('');
		} catch {
			setFailed(true);
		} finally {
			setSaving(false);
		}
	}

	return (
		<Modal isOpen onClose={onClose} title={t('bills.modal.currency')} showCancelButton cancelText={t('common.close')}>
			<div className="space-y-3">
				<p className="app-label">{t('currency.mine')}</p>
				{failed && <p role="alert" className="text-app-danger">{t('currency.failed')}</p>}
				<div className="grid grid-cols-2 gap-2">
					{options.selected.map(code => (
						<div key={code} className="flex items-stretch border">
							<button type="button" disabled={saving} title={label(code)} onClick={() => onSelect(code)}
								className={'min-h-11 flex-1 font-bold ' + (current === code ? 'bg-[#2a9d8f] text-white' : '')}>{code}</button>
							<button type="button" className="w-10 border-l disabled:opacity-25" disabled={saving || options.selected.length === 1}
								aria-label={t('common.remove') + ' ' + code} onClick={() => update(code, false)}>−</button>
						</div>
					))}
				</div>
				<input ref={search} type="search" className="settings-input" aria-label={t('currency.search')} placeholder={t('currency.search')}
					value={query} onChange={event => setQuery(event.target.value)} />
				{matches.map(code => (
					<button key={code} type="button" disabled={saving} className="flex min-h-11 w-full justify-between border-b text-left"
						onClick={() => update(code, true)}><span>{label(code)}</span><span className="shrink-0">＋ {t('common.add')}</span></button>
				))}
			</div>
		</Modal>
	);
}
