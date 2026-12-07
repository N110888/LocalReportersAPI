export interface OrganizationSeed {
  name: string;
  slug: string;
  mediaType: 'print' | 'tv' | 'digital' | 'radio' | 'news_agency' | 'other';
  website?: string;
  isVerified: boolean;
}

export const INITIAL_ORGANIZATIONS_SEED: OrganizationSeed[] = [
  {
    name: 'Eenadu',
    slug: 'eenadu',
    mediaType: 'print',
    website: 'https://www.eenadu.net',
    isVerified: true
  },
  {
    name: 'Sakshi',
    slug: 'sakshi',
    mediaType: 'print',
    website: 'https://www.sakshi.com',
    isVerified: true
  },
  {
    name: 'Andhra Jyothi',
    slug: 'andhra-jyothi',
    mediaType: 'print',
    website: 'https://www.andhrajyothy.com',
    isVerified: true
  },
  {
    name: 'Namasthe Telangana',
    slug: 'namasthe-telangana',
    mediaType: 'print',
    website: 'https://www.ntnews.com',
    isVerified: true
  },
  {
    name: 'TV9 Telugu',
    slug: 'tv9-telugu',
    mediaType: 'tv',
    website: 'https://tv9telugu.com',
    isVerified: true
  },
  {
    name: 'V6 News',
    slug: 'v6-news',
    mediaType: 'tv',
    website: 'https://www.v6velugu.com',
    isVerified: true
  },
  {
    name: 'NTV Telugu',
    slug: 'ntv-telugu',
    mediaType: 'tv',
    website: 'https://ntvtelugu.com',
    isVerified: true
  },
  {
    name: 'The Hindu',
    slug: 'the-hindu',
    mediaType: 'print',
    website: 'https://www.thehindu.com',
    isVerified: true
  },
  {
    name: 'Deccan Chronicle',
    slug: 'deccan-chronicle',
    mediaType: 'print',
    website: 'https://www.deccanchronicle.com',
    isVerified: true
  },
  {
    name: 'Press Trust of India (PTI)',
    slug: 'pti',
    mediaType: 'news_agency',
    website: 'https://www.ptinews.com',
    isVerified: true
  }
];
