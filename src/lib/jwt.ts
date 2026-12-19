import prisma from '@/lib/prisma';
import jwt from 'jsonwebtoken';

type JwtPayload = {
  userId: string;
  email: string;
  sessionVersion: number;
};

export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.trim() === '') {
    throw new Error('JWT_SECRET must be defined in environment variables');
  }
  return secret;
}

export function createToken(user: { id: string; email: string; sessionVersion: number }) {
  return jwt.sign({ userId: user.id, email: user.email, sessionVersion: user.sessionVersion }, getJwtSecret(), { expiresIn: '7d' });
}

export async function sessionUser(request: Request) {
  const header = request.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) return null;
  let decoded: JwtPayload;
  try {
    decoded = jwt.verify(header.slice(7), getJwtSecret()) as JwtPayload;
  } catch {
    return null;
  }
  if (!decoded.userId || !Number.isInteger(decoded.sessionVersion)) return null;
  return prisma.user.findFirst({
    where: { id: decoded.userId, sessionVersion: decoded.sessionVersion, isDeleted: false },
    select: { id: true, email: true, name: true, createdAt: true, sessionVersion: true },
  });
}

export async function getUserId(request: Request) {
  return (await sessionUser(request))?.id ?? null;
}
