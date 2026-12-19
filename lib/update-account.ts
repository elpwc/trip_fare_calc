import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import { sendAccountMail } from '@/lib/account-mail';
import prisma from '@/lib/prisma';
import { createToken, sessionUser } from '@/src/lib/jwt';
import { normalizeEmail, validPassword, verifyCode } from '@/lib/verification';

export async function updateAccount(request: Request, passwordOnly = false) {
  const current = await sessionUser(request);
  const fail = (error: string, status = 400) => Response.json({ error }, { status });
  if (!current) return fail('Invalid token', 401);
  const body = await request.json();
  const password = passwordOnly ? body.newPassword : body.password;
  const email = passwordOnly || body.email === undefined ? undefined : normalizeEmail(body.email);
  const name = !passwordOnly && typeof body.name === 'string' ? body.name.trim() : undefined;
  if (!name && email === undefined && password === undefined) return fail('No update fields provided');
  if (email === '' || email === current.email) return fail('Invalid email');
  if (name !== undefined && (!name || name.length > 191)) return fail('All fields required');
  const rotate = password !== undefined || !!email;
  if (rotate) {
    const account = await prisma.user.findUnique({ where: { id: current.id } });
    if (!account || typeof body.oldPassword !== 'string' || !await bcrypt.compare(body.oldPassword, account.password)) {
      return fail('Invalid old password');
    }
  }
  if (password !== undefined && !validPassword(password)) return fail('New password must be at least 6 characters');
  if (email && await prisma.user.findUnique({ where: { email } })) return fail('Email already taken');
  const verification = email ? await verifyCode(email, body.code, current.id) : null;
  if (email && !verification) return fail('Invalid verification code');
  const hash = password ? await bcrypt.hash(password, 10) : undefined;
  const updated = await prisma.$transaction(async tx => {
    if (verification && !(await tx.emailVerification.deleteMany({ where: verification })).count) return null;
    const user = await tx.user.update({
      where: { id: current.id, sessionVersion: current.sessionVersion, isDeleted: false },
      data: { name, email, password: hash, sessionVersion: rotate ? { increment: 1 } : undefined },
    });
    if (name) await tx.friend.updateMany({ where: { userId: current.id, isSelf: true, isDeleted: false }, data: { name } });
    return user;
  }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2025'].includes(error.code)) return null;
    throw error;
  });
  if (!updated) return fail('Invalid verification code');
  if (email && process.env.EMAIL_HOST) {
    await sendAccountMail(current.email, '旅行账单计算器 · 邮箱已变更',
      '您的账号已更换登录邮箱，原会话已失效。如非本人操作，请及时联系管理员。')
      .catch(() => console.error('Account change notification failed'));
  }
  const { id, createdAt } = updated;
  return Response.json({ user: { id, createdAt, name: updated.name, email: updated.email }, token: rotate ? createToken(updated) : undefined });
}
