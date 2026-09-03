import 'dotenv/config';
import * as admin from 'firebase-admin';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, UserRole, UserStatus, BusinessStatus, LaunchProgramStatus } from '@prisma/client';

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

interface SeedUserDef {
  email: string;
  password: string;
  displayName: string;
  role: UserRole;
  businessName?: string;
  businessDescription?: string;
}

const USERS_TO_SEED: SeedUserDef[] = [
  {
    email: 'admin@cityneeds.ca',
    password: 'Password@1234',
    displayName: 'CityNeeds Admin',
    role: UserRole.ADMIN,
  },
  {
    email: 'business@cityneeds.ca',
    password: 'Password@1234',
    displayName: 'Elite Pro Services',
    role: UserRole.BUSINESS_OWNER,
    businessName: 'Elite Home & Contractor Services',
    businessDescription: 'Top-rated residential and commercial home improvement services.',
  },
  {
    email: 'customer@cityneeds.ca',
    password: 'Password@1234',
    displayName: 'Alex Customer',
    role: UserRole.END_USER,
  },
];

async function seedUser(def: SeedUserDef) {
  console.log(`\n--- Seeding user: ${def.email} (${def.role}) ---`);

  let firebaseUid: string;
  try {
    const existing = await admin.auth().getUserByEmail(def.email);
    console.log(`Found existing Firebase user: ${existing.uid}`);
    await admin.auth().updateUser(existing.uid, {
      password: def.password,
      displayName: def.displayName,
      emailVerified: true,
    });
    firebaseUid = existing.uid;
    console.log(`Updated Firebase password and verified status`);
  } catch (err: any) {
    if (err.code === 'auth/user-not-found') {
      const created = await admin.auth().createUser({
        email: def.email,
        password: def.password,
        displayName: def.displayName,
        emailVerified: true,
      });
      firebaseUid = created.uid;
      console.log(`Created new Firebase user: ${firebaseUid}`);
    } else {
      throw err;
    }
  }

  // Database Upsert
  const dbUser = await prisma.user.upsert({
    where: { authExternalId: firebaseUid },
    update: {
      email: def.email,
      username: def.displayName,
      role: def.role,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
    create: {
      authExternalId: firebaseUid,
      email: def.email,
      username: def.displayName,
      role: def.role,
      status: UserStatus.ACTIVE,
      emailVerified: true,
    },
  });

  console.log(`Database User synced: ID=${dbUser.id}, Role=${dbUser.role}`);

  // If Business Owner, ensure Business profile
  if (def.role === UserRole.BUSINESS_OWNER && def.businessName) {
    let category = await prisma.category.findFirst({
      where: { slug: 'home-contractors' },
    });
    if (!category) {
      category = await prisma.category.findFirst();
    }

    if (!category) {
      console.log('Creating default category...');
      category = await prisma.category.create({
        data: {
          title: 'Home & Contractors',
          slug: 'home-contractors',
          description: 'Home improvement & contractor services',
        },
      });
    }

    const existingBiz = await prisma.business.findUnique({
      where: { ownerUserId: dbUser.id },
    });

    if (existingBiz) {
      await prisma.business.update({
        where: { id: existingBiz.id },
        data: {
          name: def.businessName,
          description: def.businessDescription || 'Professional services',
          email: def.email,
          status: BusinessStatus.ACTIVE,
          categoryId: category.id,
        },
      });
      console.log(`Updated existing Business ID=${existingBiz.id}`);
    } else {
      const newBiz = await prisma.business.create({
        data: {
          ownerUserId: dbUser.id,
          name: def.businessName,
          description: def.businessDescription || 'Professional services',
          phone: '+15551234567',
          email: def.email,
          status: BusinessStatus.ACTIVE,
          launchProgramStatus: LaunchProgramStatus.FREE,
          categoryId: category.id,
        },
      });
      console.log(`Created new Business ID=${newBiz.id}`);
    }
  }
}

async function main() {
  for (const userDef of USERS_TO_SEED) {
    await seedUser(userDef);
  }

  console.log('\n==========================================');
  console.log('✅ ALL ROLES USERS SEEDED SUCCESSFULLY!');
  console.log('==========================================');
  console.log('1. ADMIN (Web Admin & API):');
  console.log('   Email:    admin@cityneeds.ca');
  console.log('   Password: Password@1234');
  console.log('------------------------------------------');
  console.log('2. BUSINESS OWNER (Mobile App & Web):');
  console.log('   Email:    business@cityneeds.ca');
  console.log('   Password: Password@1234');
  console.log('------------------------------------------');
  console.log('3. CUSTOMER / END USER (Mobile App):');
  console.log('   Email:    customer@cityneeds.ca');
  console.log('   Password: Password@1234');
  console.log('==========================================\n');
}

main()
  .catch((err) => {
    console.error('Error seeding users:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
