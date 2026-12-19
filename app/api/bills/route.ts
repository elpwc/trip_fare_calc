import { writeBill } from '@/lib/bill-write';

export function POST(request: Request) {
	return writeBill(request);
}
