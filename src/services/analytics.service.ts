import {
  JournalistCoverage,
  JournalistProfile,
  NewsSubmission
} from '../models';
import { getStateCoverageSummary, resolveLocationsByIds } from './location.service';

export async function getPlatformAnalytics(days = 30) {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

  const [
    submissionsByCategory,
    submissionsByStatus,
    registrationFunnel,
    submissionTrend,
    stateSummary,
    coverageRows
  ] = await Promise.all([
    NewsSubmission.aggregate([
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]),
    NewsSubmission.aggregate([
      { $group: { _id: '$status', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]),
    JournalistProfile.aggregate([
      { $group: { _id: '$registrationStatus', count: { $sum: 1 } } }
    ]),
    NewsSubmission.aggregate([
      { $match: { createdAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]),
    getStateCoverageSummary(),
    JournalistCoverage.find({})
      .select('journalistProfileId locationId locationLevel')
      .lean()
  ]);

  const locMap = await resolveLocationsByIds(
    coverageRows.map((row) => String(row.locationId)),
    { includeInactive: true }
  );

  const journalistsByState = new Map<string, Set<string>>();
  for (const row of coverageRows) {
    const loc = locMap.get(String(row.locationId));
    if (!loc) continue;
    const resolvedStateId =
      loc.type === 'state' ? String(loc._id) : loc.stateId ? String(loc.stateId) : null;
    if (!resolvedStateId) continue;
    const set = journalistsByState.get(resolvedStateId) ?? new Set<string>();
    set.add(String(row.journalistProfileId));
    journalistsByState.set(resolvedStateId, set);
  }

  return {
    windowDays: days,
    submissionsByCategory: submissionsByCategory.map(
      (r: { _id: string; count: number }) => ({
        category: r._id,
        count: r.count
      })
    ),
    submissionsByStatus: submissionsByStatus.map((r: { _id: string; count: number }) => ({
      status: r._id,
      count: r.count
    })),
    registrationFunnel: registrationFunnel.map((r: { _id: string; count: number }) => ({
      status: r._id,
      count: r.count
    })),
    submissionTrend: submissionTrend.map((r: { _id: string; count: number }) => ({
      date: r._id,
      count: r.count
    })),
    stateCoverage: stateSummary.states.map((s) => ({
      stateId: s.stateId,
      code: s.code,
      name: s.name,
      districtsCount: s.districtsCount,
      coveredJournalistsCount: journalistsByState.get(s.stateId)?.size ?? 0
    }))
  };
}
