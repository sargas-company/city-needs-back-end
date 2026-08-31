import 'dotenv/config';
import * as admin from 'firebase-admin';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, NotificationType } from '@prisma/client';

const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');

if (!projectId || !clientEmail || !privateKey) {
  console.error('Firebase environment variables are missing');
  process.exit(1);
}

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert({
      projectId,
      clientEmail,
      privateKey,
    }),
    projectId,
  });
}

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});

const prisma = new PrismaClient({ adapter });

async function main() {
  const customer = await prisma.user.findUnique({
    where: { email: 'customer@cityneeds.ca' },
    include: {
      devices: true,
      needs: {
        where: {
          status: 'OPEN',
          feedback: null,
        },
        include: { category: true },
        take: 1,
      },
    },
  });

  if (!customer) {
    console.error('Customer not found');
    return;
  }

  console.log(`Found customer: ${customer.id}, Devices: ${customer.devices.length}`);

  if (customer.devices.length === 0) {
    console.error('No devices registered for customer');
    return;
  }

  const need = customer.needs[0];
  const needId = need ? need.id : '';
  const categoryTitle = need?.category?.title ?? 'Service';

  for (const device of customer.devices) {
    console.log(`Sending live FCM Push to token: ${device.token.substring(0, 30)}... (${device.platform})`);

    try {
      const message: admin.messaging.Message = {
        token: device.token,
        notification: {
          title: 'How did it go with your request? 💬',
          body: `Tap to tell us if you were contacted or found help for your ${categoryTitle} need!`,
        },
        data: {
          type: NotificationType.NEED_FEEDBACK_REQUEST,
          needId: needId,
        },
        android: {
          priority: 'high',
          notification: {
            sound: 'default',
            channelId: 'default',
            priority: 'high',
          },
        },
      };

      const response = await admin.messaging().send(message);
      console.log(`✅ Push successfully sent! Message ID: ${response}`);
    } catch (err: any) {
      console.error(`❌ FCM Send Error:`, err);
    }
  }
}

main().finally(() => prisma.$disconnect());
