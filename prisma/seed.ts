import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

const adapter = new PrismaPg({
  connectionString: process.env.DATABASE_URL!,
});

const prisma = new PrismaClient({ adapter });

// Mirrors prisma/migrations/20260924100000_fill_category_tree, which is what actually fills
// the tree (this seed is not wired into Prisma). Keep the two in sync.

type TopLevelCategory = {
  title: string;
  slug: string;
  description: string | null;
  requiresVerification: boolean;
  placeholderLabel: string | null;
};

type Subcategory = {
  parentSlug: string;
  title: string;
  slug: string;
  description?: string;
  /// Set only on rows lowered from the top level: a flag they already had is never loosened.
  /// Otherwise requiresVerification and gracePeriodHours are copied from the parent.
  requiresVerification?: boolean;
  placeholderLabel: string;
};

const topLevelCategories: TopLevelCategory[] = [
  // With subcategories: placeholderLabel lives on the leaves.
  {
    title: 'Home Services',
    slug: 'home-contractors',
    description: 'Home improvement, construction, and contractor services',
    requiresVerification: true,
    placeholderLabel: null,
  },
  {
    title: 'Food & Restaurants',
    slug: 'hotel-restaurant',
    description: 'Restaurants, cafes, and food services',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Financial Services',
    slug: 'tax-accounting',
    description: 'Accounting, tax, insurance, and financial advice',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Marketing & Creative',
    slug: 'marketing-media',
    description: 'Marketing, web, photo, and video production',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Transportation & Delivery',
    slug: 'transportation-delivery',
    description: 'Courier, freight, and local delivery services',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Beauty & Personal Care',
    slug: 'beauty-personal-care',
    description: 'Beauty, grooming, and personal care services',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Real Estate',
    slug: 'real-estate',
    description: 'Real estate agents and property services',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Health & Wellness',
    slug: 'health-wellness',
    description: 'Health, therapy, and wellness services',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Shopping & Retail',
    slug: 'shopping-retail',
    description: 'Local shops and retail businesses',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Technology Services',
    slug: 'technology-services',
    description: 'IT, software, and home technology services',
    requiresVerification: false,
    placeholderLabel: null,
  },
  // Without subcategories.
  {
    title: 'Catering Services',
    slug: 'catering-services',
    description: 'Catering and food services for events and gatherings',
    requiresVerification: true,
    placeholderLabel: 'Catering',
  },
  {
    title: 'Tiffin Services',
    slug: 'tiffin-services',
    description: 'Home-cooked meal delivery and tiffin subscription services',
    requiresVerification: false,
    placeholderLabel: 'a Tiffin Service',
  },
  {
    title: 'Event Planners',
    slug: 'event-planners',
    description: 'Event planning, coordination, and management services',
    requiresVerification: false,
    placeholderLabel: 'an Event Planner',
  },
  {
    title: 'Community',
    slug: 'community',
    description: 'Community services, local organizations, and social groups',
    requiresVerification: false,
    placeholderLabel: null,
  },
  {
    title: 'Other',
    slug: 'other',
    description: null,
    requiresVerification: false,
    placeholderLabel: null,
  },
];

const subcategories: Subcategory[] = [
  // Home Services
  {
    parentSlug: 'home-contractors',
    title: 'Plumbing',
    slug: 'plumbing',
    placeholderLabel: 'a Plumber',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Electrician',
    slug: 'electrician',
    placeholderLabel: 'an Electrician',
  },
  {
    parentSlug: 'home-contractors',
    title: 'HVAC, Heating & Cooling',
    slug: 'hvac-heating-cooling',
    placeholderLabel: 'HVAC Service',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Handyman',
    slug: 'handyman',
    placeholderLabel: 'a Handyman',
  },
  {
    parentSlug: 'home-contractors',
    title: 'General Contractor',
    slug: 'general-contractor',
    placeholderLabel: 'a General Contractor',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Home Renovations',
    slug: 'home-renovations',
    placeholderLabel: 'Home Renovations',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Roofing',
    slug: 'roofing',
    placeholderLabel: 'a Roofer',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Flooring & Tile Installation',
    slug: 'flooring-tile-installation',
    placeholderLabel: 'Flooring Installation',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Snow Removal',
    slug: 'snow-removal',
    placeholderLabel: 'Snow Removal',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Landscaping',
    slug: 'landscaping',
    placeholderLabel: 'Landscaping',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Lawn Care',
    slug: 'lawn-care',
    placeholderLabel: 'Lawn Care',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Property Maintenance',
    slug: 'property-maintenance',
    placeholderLabel: 'Property Maintenance',
  },
  {
    parentSlug: 'home-contractors',
    title: 'House Cleaning',
    slug: 'cleaning',
    description: 'Residential cleaning services',
    requiresVerification: false,
    placeholderLabel: 'House Cleaning',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Commercial Cleaning',
    slug: 'commercial-cleaning',
    placeholderLabel: 'Commercial Cleaning',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Pest Control',
    slug: 'pest-control',
    placeholderLabel: 'Pest Control',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Painting',
    slug: 'painting',
    placeholderLabel: 'a Painter',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Carpentry',
    slug: 'carpentry',
    placeholderLabel: 'a Carpenter',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Appliance Repair',
    slug: 'appliance-repair',
    placeholderLabel: 'Appliance Repair',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Locksmith',
    slug: 'locksmith',
    placeholderLabel: 'a Locksmith',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Garage Door Services',
    slug: 'garage-door-services',
    placeholderLabel: 'Garage Door Repair',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Moving Services',
    slug: 'moving-services',
    placeholderLabel: 'Movers',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Junk Removal',
    slug: 'junk-removal',
    placeholderLabel: 'Junk Removal',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Window & Door Installation',
    slug: 'window-door-installation',
    placeholderLabel: 'Window Installation',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Concrete & Masonry',
    slug: 'concrete-masonry',
    placeholderLabel: 'Concrete Work',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Fencing & Decks',
    slug: 'fencing-decks',
    placeholderLabel: 'a Fence Builder',
  },
  {
    parentSlug: 'home-contractors',
    title: 'Basement Development',
    slug: 'basement-development',
    placeholderLabel: 'Basement Development',
  },
  // Transportation & Delivery
  {
    parentSlug: 'transportation-delivery',
    title: 'Courier Services',
    slug: 'courier-services',
    placeholderLabel: 'a Courier',
  },
  {
    parentSlug: 'transportation-delivery',
    title: 'Freight Transport',
    slug: 'freight-transport',
    placeholderLabel: 'Freight Transport',
  },
  {
    parentSlug: 'transportation-delivery',
    title: 'Local Delivery',
    slug: 'local-delivery',
    placeholderLabel: 'Local Delivery',
  },
  {
    parentSlug: 'transportation-delivery',
    title: 'Liquor Delivery',
    slug: 'liquor-delivery',
    placeholderLabel: 'Liquor Delivery',
  },
  // Financial Services
  {
    parentSlug: 'tax-accounting',
    title: 'Financial Advisor',
    slug: 'financial-advisor',
    placeholderLabel: 'a Financial Advisor',
  },
  {
    parentSlug: 'tax-accounting',
    title: 'Mortgage Broker',
    slug: 'mortgage-brokers',
    description: 'Mortgage lending and home financing services',
    requiresVerification: true,
    placeholderLabel: 'a Mortgage Broker',
  },
  {
    parentSlug: 'tax-accounting',
    title: 'Insurance & Employee Benefits',
    slug: 'insurance-employee-benefits',
    placeholderLabel: 'Insurance',
  },
  {
    parentSlug: 'tax-accounting',
    title: 'Tax Preparation & Accounting',
    slug: 'tax-preparation-accounting',
    placeholderLabel: 'an Accountant',
  },
  // Marketing & Creative
  {
    parentSlug: 'marketing-media',
    title: 'Digital Marketing',
    slug: 'digital-marketing',
    placeholderLabel: 'Digital Marketing',
  },
  {
    parentSlug: 'marketing-media',
    title: 'Web Development',
    slug: 'web-development',
    placeholderLabel: 'a Web Developer',
  },
  {
    parentSlug: 'marketing-media',
    title: 'Photography',
    slug: 'photographers',
    description: 'Photography services for all occasions',
    requiresVerification: false,
    placeholderLabel: 'a Photographer',
  },
  {
    parentSlug: 'marketing-media',
    title: 'Videography',
    slug: 'videography',
    placeholderLabel: 'a Videographer',
  },
  {
    parentSlug: 'marketing-media',
    title: 'Media Production',
    slug: 'media-production',
    placeholderLabel: 'Media Production',
  },
  // Technology Services
  {
    parentSlug: 'technology-services',
    title: 'Software & IT Services',
    slug: 'software-it-services',
    placeholderLabel: 'IT Support',
  },
  {
    parentSlug: 'technology-services',
    title: 'TV & Streaming Services',
    slug: 'tv-streaming-services',
    placeholderLabel: 'TV & Streaming Setup',
  },
  // Real Estate. The slug `realtors` is REALTORS_CATEGORY_SLUG.
  {
    parentSlug: 'real-estate',
    title: 'Realtor',
    slug: 'realtors',
    description: 'Real estate agents and property services',
    requiresVerification: true,
    placeholderLabel: 'a Realtor',
  },
  // Health & Wellness
  {
    parentSlug: 'health-wellness',
    title: 'Massage Therapy',
    slug: 'massage-therapy',
    placeholderLabel: 'a Massage Therapist',
  },
  // Shopping & Retail
  {
    parentSlug: 'shopping-retail',
    title: 'Jewelry & Accessories',
    slug: 'jewelry-accessories',
    placeholderLabel: 'Jewelry',
  },
  {
    parentSlug: 'shopping-retail',
    title: 'Mattresses & Furniture',
    slug: 'mattresses-furniture',
    placeholderLabel: 'a New Mattress',
  },
  {
    parentSlug: 'shopping-retail',
    title: 'Bedroom Furniture',
    slug: 'bedroom-furniture',
    placeholderLabel: 'Bedroom Furniture',
  },
  // Food & Restaurants
  {
    parentSlug: 'hotel-restaurant',
    title: 'Pizza Restaurant',
    slug: 'pizza-restaurant',
    placeholderLabel: 'Pizza',
  },
  // Beauty & Personal Care
  {
    parentSlug: 'beauty-personal-care',
    title: 'Makeup Artist',
    slug: 'makeup-artist',
    placeholderLabel: 'a Makeup Artist',
  },
];

async function main() {
  const parents = new Map<
    string,
    { id: string; requiresVerification: boolean; gracePeriodHours: number | null }
  >();

  for (const category of topLevelCategories) {
    const row = await prisma.category.upsert({
      where: { slug: category.slug },
      update: {},
      create: category,
    });
    parents.set(row.slug, row);
  }

  for (const { parentSlug, requiresVerification, ...subcategory } of subcategories) {
    const parent = parents.get(parentSlug)!;

    await prisma.category.upsert({
      where: { slug: subcategory.slug },
      update: {},
      create: {
        ...subcategory,
        parentId: parent.id,
        requiresVerification: (requiresVerification ?? false) || parent.requiresVerification,
        gracePeriodHours: parent.gracePeriodHours,
      },
    });
  }

  console.log(
    `Seeded ${topLevelCategories.length} categories and ${subcategories.length} subcategories`,
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
