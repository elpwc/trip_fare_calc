'use client';

import { sessionFetch } from '@/src/utils/session-fetch';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppShell from '@/src/components/layout/AppShell';
import TripHistoryCard from '@/src/components/TripHistoryCard';
import { getAuthHeaders } from '@/src/utils/auth';
import { apiPath } from '@/src/config/paths';
import { getTripSortDate } from '@/src/utils/date';
import type { MessageKey } from '@/src/utils/i18n/messages';
import { Trip } from '@/src/types';
import { usePreferences } from '@/src/utils/preferences-provider';

const filterOptions = [
  { value: 'all', labelKey: 'history.filter.all' },
  { value: '7d', labelKey: 'history.filter.7d' },
  { value: '30d', labelKey: 'history.filter.30d' },
  { value: 'year', labelKey: 'history.filter.year' },
] as const;

type FilterOption = (typeof filterOptions)[number]['value'];

export default function HistoryPage() {
  const router = useRouter();
  const { t } = usePreferences();
  const [trips, setTrips] = useState<Trip[]>([]);
  const [searchText, setSearchText] = useState('');
  const [filterPeriod, setFilterPeriod] = useState<FilterOption>('all');
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    fetchTrips();
  }, []);

  const [failed, setFailed] = useState(false);
  async function fetchTrips() {
    try {
      const response = await sessionFetch(apiPath('/api/trips'), { headers: getAuthHeaders() });
      if (!response.ok) throw new Error();
      setTrips(await response.json());
      setFailed(false);
    } catch (error) {
      setFailed(true);
    } finally {
      setIsLoading(false);
    }
  };

  const filteredTrips = useMemo(() => {
    const keyword = searchText.trim().toLowerCase();
    const now = new Date();
    const end = filterPeriod === 'year' ? new Date(now.getFullYear() + 1, 0, 1)
      : new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const cutoff = filterPeriod === 'year' ? new Date(now.getFullYear(), 0, 1) : new Date(end);
    if (filterPeriod !== 'year') cutoff.setDate(end.getDate() - (filterPeriod === '7d' ? 7 : 30));

    return trips.filter((trip) => {
      if (keyword) {
        const nameMatched = trip.name.toLowerCase().includes(keyword);
        const memberMatched = trip.members.some((member) => member.name.toLowerCase().includes(keyword));
        if (!nameMatched && !memberMatched) return false;
      }
      if (filterPeriod === 'all') return true;
      const date = getTripSortDate(trip);
      return date >= cutoff && date < end;
    });
  }, [trips, searchText, filterPeriod]);

  if (failed) return <AppShell tight><p role="alert">{t('settle.fetchTripFailed')}</p><button onClick={fetchTrips}>{t('account.retry')}</button></AppShell>;

  return (
    <AppShell tight>
      <header className="mb-2 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="app-label">{t('page.history')}</p>
          <h1 className="settings-display text-2xl leading-none">{t('history.title')}</h1>
        </div>
        <span className="settings-mono text-app-muted text-[10px]">{t('history.count', { count: filteredTrips.length })}</span>
      </header>

      <div className="mb-2 flex flex-wrap gap-1">
        {filterOptions.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => setFilterPeriod(option.value)}
            className={`app-toolbar-chip ${filterPeriod === option.value ? 'app-toolbar-chip-active' : ''}`}
          >
            {t(option.labelKey as MessageKey)}
          </button>
        ))}
      </div>

      <div className="mb-2 flex gap-1">
        <input
          type="text"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          placeholder={t('history.searchPlaceholder')}
          className="settings-input py-2 text-xs"
        />
        <button type="button" onClick={() => setSearchText('')} className="app-toolbar-chip shrink-0 px-2">
          {t('common.clear')}
        </button>
      </div>

      <div className="space-y-1.5">
        {isLoading ? (
          <div className="app-empty">{t('history.loading')}</div>
        ) : filteredTrips.length === 0 ? (
          <div className="app-empty">{t('history.empty')}</div>
        ) : (
          filteredTrips.map((trip) => <TripHistoryCard key={trip.id} trip={trip} onClick={() => router.push(`/?tripId=${trip.id}`)} />)
        )}
      </div>
    </AppShell>
  );
}
