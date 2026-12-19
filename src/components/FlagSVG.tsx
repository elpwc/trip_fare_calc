'use client';

import Image from 'next/image';
import { Currency, getFlagUrl } from '@/src/utils/currencies';

export function FlagSVG({ currency, width = 32 }: { currency: Currency; width?: number }) {
	return <Image unoptimized width={width} height={width} src={getFlagUrl(currency.countryCode)} alt={currency.region} className="h-auto max-h-10 border border-gray-300" style={{ width: width + 'px' }} />;
}
