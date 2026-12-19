import { sessionUser } from '@/src/lib/jwt';

export async function GET(request: Request) {
  const user = await sessionUser(request);
  if (!user) return Response.json({ error: 'Invalid token' }, { status: 401 });
  const { id, name, email, createdAt } = user;
  return Response.json({ id, name, email, createdAt });
}
