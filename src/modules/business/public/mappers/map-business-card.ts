import { BusinessSource } from '../../../google-places/dto/external-business.dto';
import { BusinessCardDto } from '../dto/business-card.dto';

export function mapBusinessCard(
  business: {
    id: string;
    name: string;
    price: number | null;
    ratingAvg: number;
    ratingCount: number;
    serviceOnSite: boolean;
    serviceInStudio: boolean;
    logo: { url: string } | null;
    address: { city: string } | null;
    location: { lat: number; lng: number } | null;
    category: { id: string; title: string; slug: string };
    /** Every category the business is linked to, the main one included — it is filtered out here. */
    businessCategories?: { category: { id: string; title: string; slug: string } }[];
  },
  extra?: {
    distance?: number;
    isSaved?: boolean;
    source?: BusinessSource;
    isPremium?: boolean;
    isVerified?: boolean;
  },
): BusinessCardDto {
  return {
    source: extra?.source ?? BusinessSource.CN,
    id: business.id,
    name: business.name,
    logoUrl: business.logo?.url ?? null,
    price: business.price,
    city: business.address?.city ?? '',
    lat: business.location?.lat ?? null,
    lng: business.location?.lng ?? null,
    category: business.category,
    additionalCategories: (business.businessCategories ?? [])
      .map((link) => link.category)
      .filter((category) => category.id !== business.category.id)
      .sort((a, b) => a.title.localeCompare(b.title)),
    ratingAvg: business.ratingAvg,
    ratingCount: business.ratingCount,
    serviceOnSite: business.serviceOnSite,
    serviceInStudio: business.serviceInStudio,
    isSaved: extra?.isSaved ?? false,
    isPremium: extra?.isPremium ?? false,
    isVerified: extra?.isVerified ?? false,
    ...(extra?.distance !== undefined ? { distanceMeters: Math.round(extra.distance) } : {}),
  };
}
