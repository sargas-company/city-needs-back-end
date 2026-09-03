import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});

const prisma = new PrismaClient({ adapter });

async function main() {
  const customer = await prisma.user.findUnique({
    where: { email: 'customer@cityneeds.ca' },
    include: { needs: { include: { category: true } } },
  });

  if (!customer) {
    console.error('Customer not found');
    return;
  }

  console.log(`Found customer: ${customer.email} (${customer.id}) with ${customer.needs.length} needs.`);

  // Two days ago timestamp
  const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);

  // Reset feedback on first 3 needs so they are all in "PENDING" survey state (> 24 hours old, no feedback)
  const needsToReset = customer.needs.slice(0, 3);

  for (const need of needsToReset) {
    // Delete existing feedback if any
    await prisma.needFeedback.deleteMany({
      where: { needId: need.id },
    });

    // Update need createdAt to 48 hours ago and reset prompt flag
    await prisma.need.update({
      where: { id: need.id },
      data: {
        createdAt: twoDaysAgo,
        status: 'OPEN',
        feedbackPromptSentAt: null,
      },
    });

    console.log(`✅ Reset Need [${need.id}] (${need.category?.title}): Pending feedback survey ready to test.`);
  }

  console.log('\n🎉 DB Updated! You now have 3 pending needs ready for one-by-one testing:');
  needsToReset.forEach((n, idx) => {
    console.log(`  ${idx + 1}. ${n.category?.title} (Need ID: ${n.id})`);
  });
}

main()
  .catch((e) => console.error(e))
  .finally(() => prisma.$disconnect());
