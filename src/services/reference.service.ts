import {
  JOURNALIST_DESIGNATIONS,
  NEWS_CATEGORIES,
  type JournalistDesignation,
  type NewsCategory
} from '../constants/categories';
import { JournalistProfile, Organization, User } from '../models';
import { escapeRegExp } from '../utils/sanitize';
import { getGeographicStats } from './location.service';

const CATEGORY_LABELS: Record<NewsCategory, string> = {
  politics: 'Politics',
  crime: 'Crime & Law',
  agriculture: 'Agriculture',
  education: 'Education',
  civic_issues: 'Civic Issues',
  business: 'Business & Economy',
  sports: 'Sports',
  health: 'Health',
  environment: 'Environment',
  culture: 'Culture & Heritage'
};

const DESIGNATION_LABELS: Record<JournalistDesignation, string> = {
  reporter: 'Reporter',
  correspondent: 'Correspondent',
  editor: 'Editor',
  bureau_chief: 'Bureau Chief',
  freelance_journalist: 'Freelance Journalist',
  photojournalist: 'Photojournalist',
  video_journalist: 'Video Journalist'
};

export function listCategoriesAndDesignations() {
  return {
    categories: NEWS_CATEGORIES.map((code) => ({
      code,
      label: CATEGORY_LABELS[code]
    })),
    designations: JOURNALIST_DESIGNATIONS.map((code) => ({
      code,
      label: DESIGNATION_LABELS[code]
    }))
  };
}

export async function listActiveOrganizations(q?: string) {
  const query: Record<string, unknown> = { isActive: true };
  if (q && q.trim()) {
    query.name = new RegExp(escapeRegExp(q.trim()), 'i');
  }

  const docs = await Organization.find(query).sort({ name: 1 }).lean();
  return docs.map((org) => ({
    id: String(org._id),
    name: org.name,
    slug: org.slug,
    mediaType: org.mediaType,
    website: org.website ?? null,
    isVerified: org.isVerified
  }));
}

export async function getPublicCoverageStats() {
  const [geoStats, organizationsCount, approvedAgg] = await Promise.all([
    getGeographicStats(),
    Organization.countDocuments({ isActive: true }),
    JournalistProfile.aggregate([
      { $match: { registrationStatus: 'approved' } },
      {
        $lookup: {
          from: User.collection.name,
          localField: 'userId',
          foreignField: '_id',
          pipeline: [{ $match: { accountStatus: 'active' } }, { $project: { _id: 1 } }],
          as: 'activeUser'
        }
      },
      { $match: { 'activeUser.0': { $exists: true } } },
      {
        $group: {
          _id: null,
          approvedJournalistsCount: { $sum: 1 },
          verifiedJournalistsCount: {
            $sum: {
              $cond: [{ $eq: ['$verificationStatus', 'platform_verified'] }, 1, 0]
            }
          }
        }
      }
    ])
  ]);

  const counts = approvedAgg[0] as
    | { approvedJournalistsCount: number; verifiedJournalistsCount: number }
    | undefined;

  return {
    statesCount: geoStats.statesCount,
    districtsCount: geoStats.districtsCount,
    organizationsCount,
    approvedJournalistsCount: counts?.approvedJournalistsCount ?? 0,
    verifiedJournalistsCount: counts?.verifiedJournalistsCount ?? 0
  };
}
