import nodemailer from 'nodemailer';

export async function sendAccountMail(to: string, subject: string, text: string) {
	const port = parseInt(process.env.EMAIL_PORT || '587', 10);
	const secure = process.env.EMAIL_SECURE ? process.env.EMAIL_SECURE === 'true' : port === 465;
	const transporter = nodemailer.createTransport({
		host: process.env.EMAIL_HOST,
		port,
		secure,
		auth: {
			user: process.env.EMAIL_USER,
			pass: process.env.EMAIL_PASS,
		},
		requireTLS: !secure,
		connectionTimeout: 10000,
		greetingTimeout: 10000,
		socketTimeout: 10000,
	});

	const fromAddress = process.env.EMAIL_FROM?.includes('@')
		? process.env.EMAIL_FROM
		: `"${process.env.EMAIL_FROM || 'TripFareCalc'}" <${process.env.EMAIL_USER}>`;

	await transporter.sendMail({ from: fromAddress, to, subject, text });
}
