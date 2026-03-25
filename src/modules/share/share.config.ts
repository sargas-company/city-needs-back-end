export const SHARE_CONFIG = {
  deepLinkScheme: 'cityneedsfrontend://',
  appName: 'City Needs',
  fallbackTimeout: 2500,
  stores: {
    ios: 'https://apps.apple.com/app/city-needs/id0000000000', // TODO: replace with real App Store link
    android: 'https://play.google.com/store/apps/details?id=com.cityneeds.app', // TODO: replace with real Google Play link
  },
  ogDefaults: {
    siteName: 'City Needs',
  },
};

export type ShareEntityType = 'reel' | 'business' | 'profile';

export interface ShareEntityConfig {
  type: ShareEntityType;
  title: string;
  description: string;
}

export const SHARE_ENTITIES: Record<ShareEntityType, ShareEntityConfig> = {
  reel: {
    type: 'reel',
    title: 'Check out this reel on City Needs!',
    description: 'Watch this reel on City Needs app',
  },
  business: {
    type: 'business',
    title: 'Check out this business on City Needs!',
    description: 'View this business on City Needs app',
  },
  profile: {
    type: 'profile',
    title: 'Check out this profile on City Needs!',
    description: 'View this profile on City Needs app',
  },
};
