import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  PrismaClient,
  NeedUrgency,
  NeedStatus,
  NeedOutcomeStatus,
  OfferStatus,
  NotificationType,
  LocationSource,
  BusinessStatus,
  LaunchProgramStatus,
} from '@prisma/client';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});

const prisma = new PrismaClient({ adapter });

async function main() {
  console.log('--- Seeding Comprehensive Test Data for customer@cityneeds.ca ---');

  const customerUser = await prisma.user.findUnique({
    where: { email: 'customer@cityneeds.ca' },
  });

  if (!customerUser) {
    console.error('Customer user customer@cityneeds.ca not found. Please run seed-users first.');
    process.exit(1);
  }

  // 1. Ensure Customer Location & Gamification Balance
  await prisma.location.upsert({
    where: { userId: customerUser.id },
    update: {
      lat: 50.4452,
      lng: -104.6189,
      formattedAddress: '2150 Scarth St, Regina, SK S4P 2H7, Canada',
      source: LocationSource.manual,
    },
    create: {
      userId: customerUser.id,
      lat: 50.4452,
      lng: -104.6189,
      formattedAddress: '2150 Scarth St, Regina, SK S4P 2H7, Canada',
      source: LocationSource.manual,
    },
  });

  await prisma.gamificationPointBalance.upsert({
    where: { userId: customerUser.id },
    update: { totalPoints: 250, currentLevel: 2 },
    create: { userId: customerUser.id, totalPoints: 250, currentLevel: 2 },
  });

  console.log('✅ Customer profile, location, and gamification points updated.');

  // 2. Fetch categories
  const categories = await prisma.category.findMany();
  const getCat = (slug: string) => categories.find((c) => c.slug === slug) || categories[0];

  const homeCat = getCat('home-contractors');
  const cleaningCat = getCat('cleaning');
  const photoCat = getCat('photographers');
  const cateringCat = getCat('catering-services');

  // 3. Ensure a few active businesses for offers
  const businessOwnerUser = await prisma.user.findUnique({
    where: { email: 'business@cityneeds.ca' },
    include: { business: true },
  });

  let eliteBiz = businessOwnerUser?.business;
  if (!eliteBiz) {
    eliteBiz = await prisma.business.findFirst({ where: { status: BusinessStatus.ACTIVE } });
  }

  // Ensure a secondary business for extra offers
  let sparkCleanBiz = await prisma.business.findFirst({
    where: { name: 'Sparkle Clean Pros' },
  });

  if (!sparkCleanBiz) {
    const sparkOwner = await prisma.user.upsert({
      where: { email: 'cleaner@cityneeds.ca' },
      update: {},
      create: {
        authExternalId: 'cleaner-test-uid-1234',
        email: 'cleaner@cityneeds.ca',
        username: 'Sparkle Cleaner',
        role: 'BUSINESS_OWNER',
        status: 'ACTIVE',
        emailVerified: true,
      },
    });

    sparkCleanBiz = await prisma.business.create({
      data: {
        ownerUserId: sparkOwner.id,
        name: 'Sparkle Clean Pros',
        description: 'Residential & commercial premium cleaning services in Regina.',
        phone: '+13065558899',
        email: 'cleaner@cityneeds.ca',
        status: BusinessStatus.ACTIVE,
        launchProgramStatus: LaunchProgramStatus.FREE,
        categoryId: cleaningCat.id,
        ratingAvg: 4.9,
        ratingCount: 12,
      },
    });
  }

  // 4. Clear existing needs for customer to seed clean, realistic test states
  await prisma.need.deleteMany({
    where: { userId: customerUser.id },
  });

  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;
  const hourMs = 60 * 60 * 1000;

  // --- NEED 1: 26h Old (Eligible for Feedback Modal prompt!) ---
  const need1CreatedAt = new Date(now - 26 * hourMs);
  const need1 = await prisma.need.create({
    data: {
      userId: customerUser.id,
      categoryId: homeCat.id,
      description: 'Emergency plumbing: Bathroom sink pipe leak repair and faucet replacement needed.',
      price: 160,
      urgency: NeedUrgency.HIGH,
      lat: 50.4452,
      lng: -104.6189,
      status: NeedStatus.OPEN,
      expiresAt: new Date(now + 6 * dayMs),
      matchedBusinessCount: 2,
      createdAt: need1CreatedAt,
      updatedAt: need1CreatedAt,
    },
  });

  if (eliteBiz) {
    await prisma.offer.create({
      data: {
        needId: need1.id,
        businessId: eliteBiz.id,
        price: 150,
        message: 'Hi Alex! We have master plumbers available tomorrow morning at 10 AM. Free inspection included.',
        status: OfferStatus.ACTIVE,
        createdAt: new Date(now - 20 * hourMs),
      },
    });
  }

  // --- NEED 2: Active Need with Multiple Offers ---
  const need2CreatedAt = new Date(now - 4 * hourMs);
  const need2 = await prisma.need.create({
    data: {
      userId: customerUser.id,
      categoryId: cleaningCat.id,
      description: 'Deep apartment move-out cleaning for 2-bedroom 2-bathroom suite, including oven and windows.',
      price: 220,
      urgency: NeedUrgency.MEDIUM,
      lat: 50.4452,
      lng: -104.6189,
      status: NeedStatus.OPEN,
      expiresAt: new Date(now + 7 * dayMs),
      matchedBusinessCount: 3,
      createdAt: need2CreatedAt,
      updatedAt: need2CreatedAt,
    },
  });

  if (sparkCleanBiz) {
    await prisma.offer.create({
      data: {
        needId: need2.id,
        businessId: sparkCleanBiz.id,
        price: 200,
        message: 'Hello! We specialize in move-out deep cleaning with eco-friendly supplies. Guaranteed deposit return.',
        status: OfferStatus.ACTIVE,
        createdAt: new Date(now - 3 * hourMs),
      },
    });
  }

  if (eliteBiz) {
    await prisma.offer.create({
      data: {
        needId: need2.id,
        businessId: eliteBiz.id,
        price: 215,
        message: 'We can handle this tomorrow! 2 cleaners for 3 hours, all equipment provided.',
        status: OfferStatus.ACTIVE,
        createdAt: new Date(now - 2 * hourMs),
      },
    });
  }

  // --- NEED 3: Newly Created Need ---
  const need3CreatedAt = new Date(now - 30 * 60 * 1000);
  await prisma.need.create({
    data: {
      userId: customerUser.id,
      categoryId: photoCat.id,
      description: 'Family outdoor portrait photoshoot in Wascana Park for 6 people. 1 hour session + edited digital photos.',
      price: 300,
      urgency: NeedUrgency.LOW,
      lat: 50.4452,
      lng: -104.6189,
      status: NeedStatus.OPEN,
      expiresAt: new Date(now + 10 * dayMs),
      matchedBusinessCount: 1,
      createdAt: need3CreatedAt,
      updatedAt: need3CreatedAt,
    },
  });

  // --- NEED 4: Already Solved & Closed with Feedback ---
  const need4CreatedAt = new Date(now - 4 * dayMs);
  const need4 = await prisma.need.create({
    data: {
      userId: customerUser.id,
      categoryId: cateringCat.id,
      description: 'Catering dinner buffet for birthday party (25 guests). Indian vegetarian & appetizers.',
      price: 650,
      urgency: NeedUrgency.LOW,
      lat: 50.4452,
      lng: -104.6189,
      status: NeedStatus.COMPLETED,
      expiresAt: new Date(now - 1 * dayMs),
      matchedBusinessCount: 2,
      createdAt: need4CreatedAt,
      updatedAt: new Date(now - 2 * dayMs),
    },
  });

  await prisma.needFeedback.create({
    data: {
      needId: need4.id,
      userId: customerUser.id,
      wasContacted: true,
      hiredBusiness: true,
      hiredBusinessId: eliteBiz?.id || null,
      stillNeedHelp: false,
      outcomeStatus: NeedOutcomeStatus.SOLVED,
      comments: 'The food was delicious and delivered right on time! Guests loved the samosas.',
      createdAt: new Date(now - 2 * dayMs),
    },
  });

  // --- NEED 5: No Contact / Seeking Providers (30h old) ---
  const need5CreatedAt = new Date(now - 30 * hourMs);
  await prisma.need.create({
    data: {
      userId: customerUser.id,
      categoryId: homeCat.id,
      description: 'Custom antique hardwood grandfather clock mechanism repair and calibration.',
      price: 180,
      urgency: NeedUrgency.LOW,
      lat: 50.4452,
      lng: -104.6189,
      status: NeedStatus.OPEN,
      expiresAt: new Date(now + 5 * dayMs),
      matchedBusinessCount: 0,
      createdAt: need5CreatedAt,
      updatedAt: need5CreatedAt,
    },
  });

  // 5. Seed Notifications
  await prisma.notification.deleteMany({
    where: { userId: customerUser.id },
  });

  await prisma.notification.createMany({
    data: [
      {
        userId: customerUser.id,
        type: NotificationType.NEED_FEEDBACK_REQUEST,
        title: 'How did it go with your request?',
        body: 'Tell us if businesses contacted you or if you hired someone for your Plumbing request.',
        data: { needId: need1.id },
        createdAt: new Date(now - 2 * hourMs),
      },
      {
        userId: customerUser.id,
        type: NotificationType.OFFER_CREATED,
        title: 'New offer received! 🎉',
        body: 'Sparkle Clean Pros sent you an offer for $200 for your Deep Cleaning request.',
        data: { needId: need2.id },
        createdAt: new Date(now - 3 * hourMs),
      },
      {
        userId: customerUser.id,
        type: NotificationType.OFFER_CREATED,
        title: 'New offer received! 🎉',
        body: 'Elite Home & Contractor Services sent you an offer for $215.',
        data: { needId: need2.id },
        createdAt: new Date(now - 2 * hourMs),
      },
    ],
  });

  console.log('\n======================================================');
  console.log('✅ CUSTOMER TEST DATA CREATED SUCCESSFULLY!');
  console.log('======================================================');
  console.log('User Account:     customer@cityneeds.ca / Password@1234');
  console.log('Location:         Regina, SK (2150 Scarth St)');
  console.log('Points Balance:   250 Points (Level 2)');
  console.log('Seeded Needs:');
  console.log('  1. [FEEDBACK READY] "Emergency plumbing repair" (26h old, 1 offer, feedback prompt active)');
  console.log('  2. [ACTIVE OFFERS]   "Deep apartment move-out cleaning" (2 active offers)');
  console.log('  3. [NEWLY CREATED]   "Family outdoor photoshoot" (Just posted, open)');
  console.log('  4. [COMPLETED/SOLVED]"Catering dinner buffet" (Closed, Solved with 5-star comments)');
  console.log('  5. [NO RESPONSES]    "Antique clock repair" (30h old, 0 responses, test No-contact path)');
  console.log('Notifications:    3 test push notifications ready in inbox.');
  console.log('======================================================\n');
}

main()
  .catch((err) => {
    console.error('Error seeding customer data:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
