import { NextRequest } from 'next/server';
import { getUserId } from '@/src/lib/jwt';
import { getTripAccess } from '@/lib/trip-access';
import { subscribeTripEvents } from '@/lib/trip-realtime';
import type { TripBillEvent } from '@/src/types/trip-realtime';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
	const userId = await getUserId(request);
	if (!userId) {
		return new Response('Unauthorized', { status: 401 });
	}

	const { id: tripId } = await params;
	const access = await getTripAccess(userId, tripId);
	if (!access) {
		return new Response('Not found', { status: 404 });
	}

	const encoder = new TextEncoder();
	let unsubscribe: (() => void) | null = null;
	let heartbeat: ReturnType<typeof setInterval> | null = null;

	let revision = access.trip.revision;
	let stopped = false;
	const stop = () => {
		stopped = true;
		unsubscribe?.();
		if (heartbeat) clearInterval(heartbeat);
	};
	const stream = new ReadableStream({
		start(controller) {
			const send = (payload: unknown) => {
				if (!stopped) controller.enqueue(encoder.encode('data: ' + JSON.stringify(payload) + '\n\n'));
			};
			const check = async (event?: TripBillEvent) => {
				try {
					const current = await getUserId(request);
					const next = current === userId && await getTripAccess(userId, tripId);
					if (stopped) return;
					if (!next) {
						send({ type: 'refresh' });
						stop();
						controller.close();
						return;
					}
					if (event) send(event);
					else if (revision !== next.trip.revision) send({ type: 'refresh' });
					else controller.enqueue(encoder.encode(': ping\n\n'));
					revision = next.trip.revision;
				} catch {
					if (!stopped) {
						stop();
						controller.close();
					}
				}
			};
			send({ type: 'connected', tripId });
			unsubscribe = subscribeTripEvents(tripId, userId, event => { void check(event); });
			heartbeat = setInterval(check, 8000);
			request.signal.addEventListener('abort', stop, { once: true });
		},
		cancel: stop,
	});

	return new Response(stream, {
		headers: {
			'Content-Type': 'text/event-stream; charset=utf-8',
			'Cache-Control': 'no-cache, no-transform',
			Connection: 'keep-alive',
			'X-Accel-Buffering': 'no',
		},
	});
}
