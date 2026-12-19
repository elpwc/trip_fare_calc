import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { sendAccountMail } from '@/lib/account-mail';
import { Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { getJwtSecret, getUserId } from '@/src/lib/jwt';
import { normalizeEmail } from '@/lib/verification';
import crypto from 'crypto';

export async function POST(request: NextRequest) {
	try {
		getJwtSecret();
		const input = await request.json();
		const email = normalizeEmail(input.email);
		const userId = input.changeEmail ? await getUserId(request) : null;
		if (input.changeEmail && !userId) return NextResponse.json({ error: 'Invalid token' }, { status: 401 });
		if (!email) {
			return NextResponse.json({ error: 'Invalid email' }, { status: 400 });
		}

		// 检查邮箱是否已注册
		const existingUser = await prisma.user.findUnique({
			where: { email },
		});

		if (existingUser) {
			return NextResponse.json({ error: 'Email already registered' }, { status: 400 });
		}

		const previous = await prisma.emailVerification.findUnique({ where: { email } });
		const cooldown = NextResponse.json({ error: 'Code recently sent' }, { status: 429 });
		if (previous && Date.now() - previous.createdAt.getTime() < 60000) return cooldown;
		const code = String(crypto.randomInt(100000, 1000000));
		const token = await bcrypt.hash((userId ?? 'register') + ':' + code, 10);
		const data = { email, token, attempts: 0, createdAt: new Date(), expiresAt: new Date(Date.now() + 600000) };
		if (previous) {
			const updated = await prisma.emailVerification.updateMany({ where: { id: previous.id, token: previous.token }, data });
			if (!updated.count) return cooldown;
		} else {
			await prisma.emailVerification.create({ data });
		}

		await sendAccountMail(email, '旅行账单计算器 · 邮箱验证', '您的验证码为 ' + code + '，10 分钟内有效。').catch(async error => {
			if (previous) {
				await prisma.emailVerification.updateMany({ where: { email, token }, data: {
					token: previous.token, expiresAt: previous.expiresAt, attempts: previous.attempts,
				} });
			} else {
				await prisma.emailVerification.deleteMany({ where: { email, token } });
			}
			throw error;
		});

		return NextResponse.json({ message: 'Verification code sent' });
	} catch (error) {
		if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
			return NextResponse.json({ error: 'Code recently sent' }, { status: 429 });
		}
		console.error('Verification email delivery failed');
		return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
	}
}
