import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { normalizeEmail, validPassword, verifyCode } from '@/lib/verification';
import { createToken, getJwtSecret } from '@/src/lib/jwt';

export async function POST(request: NextRequest) {
  try {
    getJwtSecret();
    const input = await request.json();
    const email = normalizeEmail(input.email);
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    const { password, code } = input;

    if (!email || !name || name.length > 191 || !password || !code) {
      return NextResponse.json({ error: 'All fields required' }, { status: 400 });
    }

    if (!validPassword(password)) {
      return NextResponse.json({ error: 'Password must be at least 6 characters' }, { status: 400 });
    }

    const verification = await verifyCode(email, code, 'register');
    if (!verification) return NextResponse.json({ error: 'Invalid verification code' }, { status: 400 });

    const existingUser = await prisma.user.findUnique({
      where: { email },
    });

    if (existingUser) {
      return NextResponse.json({ error: 'Email already registered' }, { status: 400 });
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const user = await prisma.$transaction(async (tx) => {
      const consumed = await tx.emailVerification.deleteMany({ where: verification });
      if (!consumed.count) return null;
      const createdUser = await tx.user.create({
        data: {
          email,
          name,
          password: passwordHash,
        },
      });

      await tx.friend.create({
        data: {
          userId: createdUser.id,
          name: name.trim(),
          isSelf: true,
        },
      });

      return createdUser;
    });

    if (!user) return NextResponse.json({ error: 'Invalid verification code' }, { status: 400 });
    const token = createToken(user);

    return NextResponse.json({
      message: 'User registered successfully',
      token,
      user: { id: user.id, email: user.email, name: user.name },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Email already registered' }, { status: 409 });
    }
    console.error('Register error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
