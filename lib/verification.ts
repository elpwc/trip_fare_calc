import bcrypt from 'bcryptjs';
import prisma from '@/lib/prisma';

export function normalizeEmail(input: unknown) {
  if (typeof input !== 'string') return '';
  const email = input.trim().toLowerCase();
  return email.length <= 191 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email) ? email : '';
}

export function validPassword(input: unknown): input is string {
  return typeof input === 'string' && input.length >= 6 && !bcrypt.truncates(input);
}

export async function verifyCode(email: string, code: unknown, purpose: string) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const entry = await prisma.emailVerification.findUnique({ where: { email } });
  if (!entry || entry.expiresAt <= new Date() || entry.attempts >= 5) return null;
  const reservation = await prisma.emailVerification.updateMany({
    where: { id: entry.id, token: entry.token, attempts: { lt: 5 } },
    data: { attempts: { increment: 1 } },
  });
  if (!reservation.count || !await bcrypt.compare(purpose + ':' + code, entry.token)) return null;
  return { id: entry.id, token: entry.token, expiresAt: { gt: new Date() } };
}
