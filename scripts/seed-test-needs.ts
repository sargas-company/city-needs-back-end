import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  NeedAdminAction,
  NeedStatus,
  NeedUrgency,
  PrismaClient,
  UserRole,
  UserStatus,
} from '@prisma/client';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});

const prisma = new PrismaClient({ adapter });

async function seedTestNeeds() {
  console.log('🌱 Seeding test users, needs, and audit logs...');

  // 1. Get or create test user
  let testUser = await prisma.user.findFirst({
    where: { email: 'john.doe@example.com' },
  });

  if (!testUser) {
    testUser = await prisma.user.create({
      data: {
        email: 'john.doe@example.com',
        username: 'johndoe',
        phone: '+13065550199',
        authExternalId: 'test-firebase-user-john-doe',
        role: UserRole.END_USER,
        status: UserStatus.ACTIVE,
        emailVerified: true,
        address: {
          create: {
            city: 'Saskatoon',
            countryCode: 'CA',
            state: 'SK',
            addressLine1: '123 Main Street',
            zip: 'S7K 0W8',
          },
        },
      },
    });
    console.log('✅ Created test user: john.doe@example.com');
  }

  // 2. Get admin user for audit log references
  const adminUser = await prisma.user.findFirst({
    where: { role: UserRole.ADMIN },
  });
  const adminUserId = adminUser?.id || testUser.id;

  // 3. Get categories
  const cleaningCat = await prisma.category.findFirst({
    where: { slug: 'cleaning' },
  });
  const photoCat = await prisma.category.findFirst({
    where: { slug: 'photographers' },
  });
  const cateringCat = await prisma.category.findFirst({
    where: { slug: 'catering-services' },
  });
  const contractorsCat = await prisma.category.findFirst({
    where: { slug: 'home-contractors' },
  });

  if (!cleaningCat || !photoCat || !cateringCat || !contractorsCat) {
    console.error('❌ Categories not found. Please run base seed first.');
    return;
  }

  const now = new Date();
  const futureExpiry = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000); // 14 days later

  // 4. Create Need 1: OPEN
  const need1 = await prisma.need.create({
    data: {
      userId: testUser.id,
      categoryId: cleaningCat.id,
      description: 'Emergency move-out deep cleaning required for 3BHK condo\nNeed full kitchen, bathrooms, oven, windows and carpet steam cleaning before tenancy handover this Saturday.',
      status: NeedStatus.OPEN,
      price: 35000, // $350.00
      urgency: NeedUrgency.HIGH,
      lat: 52.1332,
      lng: -106.6700,
      expiresAt: futureExpiry,
      matchRadiusKm: 25,
      matchedBusinessCount: 4,
      matchedAt: now,
    },
  });

  // 5. Create Need 2: MATCHED
  const need2 = await prisma.need.create({
    data: {
      userId: testUser.id,
      categoryId: photoCat.id,
      description: 'Photographer needed for toddler 1st birthday party\nLooking for 2-3 hours coverage on Sunday afternoon, family portraits + candid shots, high-resolution digital album included.',
      status: NeedStatus.MATCHED,
      price: 25000, // $250.00
      urgency: NeedUrgency.MEDIUM,
      lat: 52.1579,
      lng: -106.6702,
      expiresAt: futureExpiry,
      matchRadiusKm: 30,
      matchedBusinessCount: 6,
      matchedAt: now,
    },
  });

  // 6. Create Need 3: IN_PROGRESS
  const need3 = await prisma.need.create({
    data: {
      userId: testUser.id,
      categoryId: cateringCat.id,
      description: 'Corporate lunch catering for 50 people\nAssorted hot & cold appetizers, vegan/gluten-free options required. Delivery to downtown office by 11:30 AM.',
      status: NeedStatus.IN_PROGRESS,
      price: 120000, // $1200.00
      urgency: NeedUrgency.MEDIUM,
      lat: 52.1280,
      lng: -106.6550,
      expiresAt: futureExpiry,
      matchRadiusKm: 20,
      matchedBusinessCount: 3,
      matchedAt: now,
    },
  });

  // 7. Create Need 4: BUSINESS_RESPONDED
  const need4 = await prisma.need.create({
    data: {
      userId: testUser.id,
      categoryId: contractorsCat.id,
      description: 'Basement bathroom renovation contractor\nNeed plumbing rough-in, tile installation, drywall, vanity install and electrical fixtures for legal suite bathroom.',
      status: NeedStatus.BUSINESS_RESPONDED,
      price: 650000, // $6500.00
      urgency: NeedUrgency.LOW,
      lat: 52.1400,
      lng: -106.6300,
      expiresAt: futureExpiry,
      matchRadiusKm: 35,
      matchedBusinessCount: 8,
      matchedAt: now,
    },
  });

  // 8. Add sample audit logs to need1 to demonstrate timeline
  await prisma.needAuditLog.createMany({
    data: [
      {
        needId: need1.id,
        adminUserId: adminUserId,
        action: NeedAdminAction.CORRECT_CATEGORY,
        meta: {
          fromCategoryId: contractorsCat.id,
          fromCategoryTitle: 'Home & Contractors',
          toCategoryId: cleaningCat.id,
          toCategoryTitle: 'Cleaning',
        },
        createdAt: new Date(Date.now() - 3600000), // 1 hour ago
      },
      {
        needId: need1.id,
        adminUserId: adminUserId,
        action: NeedAdminAction.RERUN_MATCHING,
        createdAt: new Date(Date.now() - 1800000), // 30 mins ago
      },
    ],
  });

  console.log('✅ Created 4 active sample needs with audit logs:');
  console.log(`  1. [OPEN] ${need1.id} (Cleaning)`);
  console.log(`  2. [MATCHED] ${need2.id} (Photographers)`);
  console.log(`  3. [IN_PROGRESS] ${need3.id} (Catering)`);
  console.log(`  4. [BUSINESS_RESPONDED] ${need4.id} (Home & Contractors)`);
}

seedTestNeeds()
  .catch((e) => {
    console.error('Error seeding test needs:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
