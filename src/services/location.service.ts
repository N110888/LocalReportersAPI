import mongoose from 'mongoose';
import type { LocationLevel } from '../constants/locations';
import { Location } from '../models';
import { NotFoundError } from '../utils/errors';
import { escapeRegExp } from '../utils/sanitize';

export interface LocationDto {
  id: string;
  code: string;
  name: string;
  slug: string;
  type: LocationLevel;
  parentId: string | null;
  stateId: string | null;
  districtId: string | null;
  constituencyId: string | null;
  mandalId: string | null;
}

export interface ResolvedLocationRecord {
  _id: mongoose.Types.ObjectId;
  code: string;
  name: string;
  slug: string;
  type: LocationLevel;
  parentId: mongoose.Types.ObjectId | null;
  stateId?: mongoose.Types.ObjectId;
  districtId?: mongoose.Types.ObjectId;
  constituencyId?: mongoose.Types.ObjectId;
  mandalId?: mongoose.Types.ObjectId;
  ancestors: mongoose.Types.ObjectId[];
  isActive: boolean;
  centerId?: mongoose.Types.ObjectId;
}

const TARGET_STATE_CODES: Record<string, string> = {
  'andhra pradesh': 'IN-AP',
  telangana: 'IN-TG'
};

const CACHE_TTL_MS = 5 * 60 * 1000;

interface MeeBuddyTreeCache {
  dbKey: string;
  loadedAt: number;
  hasMeeBuddyCollections: boolean;
  states: ResolvedLocationRecord[];
  districts: ResolvedLocationRecord[];
  constituencies: ResolvedLocationRecord[];
  mandals: ResolvedLocationRecord[];
  byId: Map<string, ResolvedLocationRecord>;
  districtsByState: Map<string, ResolvedLocationRecord[]>;
  constituenciesByDistrict: Map<string, ResolvedLocationRecord[]>;
  constituenciesByState: Map<string, ResolvedLocationRecord[]>;
  mandalsByConstituency: Map<string, ResolvedLocationRecord[]>;
  mandalsByDistrict: Map<string, ResolvedLocationRecord[]>;
  allCenters: mongoose.Types.ObjectId[];
  centersByState: Map<string, mongoose.Types.ObjectId[]>;
  mandalIdsByState: Map<string, mongoose.Types.ObjectId[]>;
  allMandalIds: mongoose.Types.ObjectId[];
  villagesCount?: number;
}

let treeCache: MeeBuddyTreeCache | null = null;
let treeLoadPromise: Promise<MeeBuddyTreeCache> | null = null;

export function resetLocationCache(): void {
  treeCache = null;
  treeLoadPromise = null;
}

function toSlug(name: string, fallbackId: unknown): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || String(fallbackId).toLowerCase();
}

function buildCode(prefix: string, name: string, id: unknown): string {
  const shortSlug = name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 18);
  const suffix = String(id).slice(-6).toUpperCase();
  return shortSlug ? `${prefix}_${shortSlug}_${suffix}` : `${prefix}_${suffix}`;
}

function toLocationDto(doc: {
  _id: unknown;
  code: string;
  name: string;
  slug: string;
  type: LocationLevel;
  parentId?: unknown;
  stateId?: unknown;
  districtId?: unknown;
  constituencyId?: unknown;
  mandalId?: unknown;
}): LocationDto {
  return {
    id: String(doc._id),
    code: doc.code,
    name: doc.name,
    slug: doc.slug,
    type: doc.type,
    parentId: doc.parentId ? String(doc.parentId) : null,
    stateId: doc.stateId ? String(doc.stateId) : null,
    districtId: doc.districtId ? String(doc.districtId) : null,
    constituencyId: doc.constituencyId ? String(doc.constituencyId) : null,
    mandalId: doc.mandalId ? String(doc.mandalId) : null
  };
}

function normalizeCustomDoc(doc: {
  _id: unknown;
  code: string;
  name: string;
  slug: string;
  type: LocationLevel;
  parentId?: unknown;
  stateId?: unknown;
  districtId?: unknown;
  constituencyId?: unknown;
  mandalId?: unknown;
  ancestors?: unknown[];
  isActive: boolean;
}): ResolvedLocationRecord {
  return {
    _id: new mongoose.Types.ObjectId(String(doc._id)),
    code: doc.code,
    name: doc.name,
    slug: doc.slug,
    type: doc.type,
    parentId: doc.parentId ? new mongoose.Types.ObjectId(String(doc.parentId)) : null,
    stateId: doc.stateId ? new mongoose.Types.ObjectId(String(doc.stateId)) : undefined,
    districtId: doc.districtId ? new mongoose.Types.ObjectId(String(doc.districtId)) : undefined,
    constituencyId: doc.constituencyId
      ? new mongoose.Types.ObjectId(String(doc.constituencyId))
      : undefined,
    mandalId: doc.mandalId ? new mongoose.Types.ObjectId(String(doc.mandalId)) : undefined,
    ancestors: (doc.ancestors ?? []).map((id) => new mongoose.Types.ObjectId(String(id))),
    isActive: doc.isActive
  };
}

async function loadMeeBuddyTree(): Promise<MeeBuddyTreeCache> {
  const db = mongoose.connection.db;
  const dbKey = db ? `${db.databaseName}:${mongoose.connection.host}` : 'none';

  if (
    treeCache &&
    treeCache.dbKey === dbKey &&
    Date.now() - treeCache.loadedAt < CACHE_TTL_MS
  ) {
    return treeCache;
  }

  if (treeLoadPromise) {
    return treeLoadPromise;
  }

  treeLoadPromise = (async () => {
    const emptyTree: MeeBuddyTreeCache = {
      dbKey,
      loadedAt: Date.now(),
      hasMeeBuddyCollections: false,
      states: [],
      districts: [],
      constituencies: [],
      mandals: [],
      byId: new Map(),
      districtsByState: new Map(),
      constituenciesByDistrict: new Map(),
      constituenciesByState: new Map(),
      mandalsByConstituency: new Map(),
      mandalsByDistrict: new Map(),
      allCenters: [],
      centersByState: new Map(),
      mandalIdsByState: new Map(),
      allMandalIds: []
    };

    if (!db) {
      treeCache = emptyTree;
      return emptyTree;
    }

    const colNames = new Set(
      (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name)
    );
    const hasMeeBuddy =
      colNames.has('states') &&
      colNames.has('districts') &&
      colNames.has('constituencies') &&
      colNames.has('mandals') &&
      colNames.has('villages');

    if (!hasMeeBuddy) {
      treeCache = emptyTree;
      return emptyTree;
    }

    const rawStates = await db
      .collection('states')
      .find({
        name: { $in: [/^andhra pradesh$/i, /^telangana$/i] },
        status: { $ne: 'deleted' }
      })
      .project({ _id: 1, name: 1, status: 1 })
      .toArray();

    if (rawStates.length === 0) {
      treeCache = emptyTree;
      return emptyTree;
    }

    const states: ResolvedLocationRecord[] = rawStates
      .map((s) => {
        const name = String(s.name ?? '').trim();
        const stateObjId = new mongoose.Types.ObjectId(String(s._id));
        const code = TARGET_STATE_CODES[name.toLowerCase()] ?? buildCode('ST', name, s._id);
        return {
          _id: stateObjId,
          code,
          name,
          slug: toSlug(name, s._id),
          type: 'state' as const,
          parentId: null,
          ancestors: [],
          isActive: true
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const stateObjIds = states.map((s) => s._id);
    const stateSet = new Set(stateObjIds.map((id) => String(id)));

    const [rawDistricts, rawConstituenciesAll] = await Promise.all([
      db
        .collection('districts')
        .find({ state: { $in: stateObjIds }, status: { $ne: 'deleted' } })
        .project({ _id: 1, name: 1, state: 1 })
        .toArray(),
      db
        .collection('constituencies')
        .find({ isoldconst: { $ne: true }, status: { $ne: 'deleted' } })
        .project({ _id: 1, name: 1, district: 1 })
        .toArray()
    ]);

    const districts: ResolvedLocationRecord[] = rawDistricts
      .filter((d) => d.name && d.state && stateSet.has(String(d.state)))
      .map((d) => {
        const name = String(d.name).trim();
        const distId = new mongoose.Types.ObjectId(String(d._id));
        const stId = new mongoose.Types.ObjectId(String(d.state));
        return {
          _id: distId,
          code: buildCode('DIST', name, d._id),
          name,
          slug: toSlug(name, d._id),
          type: 'district' as const,
          parentId: stId,
          stateId: stId,
          ancestors: [stId],
          isActive: true
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const districtById = new Map(districts.map((d) => [String(d._id), d]));
    const districtObjIds = districts.map((d) => d._id);

    const constituencies: ResolvedLocationRecord[] = rawConstituenciesAll
      .filter((c) => c.name && c.district && districtById.has(String(c.district)))
      .map((c) => {
        const name = String(c.name).trim();
        const dist = districtById.get(String(c.district))!;
        const cId = new mongoose.Types.ObjectId(String(c._id));
        return {
          _id: cId,
          code: buildCode('CON', name, c._id),
          name,
          slug: toSlug(name, c._id),
          type: 'constituency' as const,
          parentId: dist._id,
          stateId: dist.stateId,
          districtId: dist._id,
          ancestors: [dist.stateId!, dist._id],
          isActive: true
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const constituencyById = new Map(constituencies.map((c) => [String(c._id), c]));

    const rawMandals = await db
      .collection('mandals')
      .find({ district: { $in: districtObjIds }, status: { $ne: 'deleted' } })
      .project({ _id: 1, name: 1, district: 1, constituency: 1, center: 1 })
      .toArray();

    const mandals: ResolvedLocationRecord[] = rawMandals
      .filter((m) => m.name && m.district && districtById.has(String(m.district)))
      .map((m) => {
        const name = String(m.name).trim();
        const dist = districtById.get(String(m.district))!;
        const matchedConst =
          m.constituency && constituencyById.has(String(m.constituency))
            ? constituencyById.get(String(m.constituency))!
            : undefined;
        const mId = new mongoose.Types.ObjectId(String(m._id));
        const ancestors = matchedConst
          ? [dist.stateId!, dist._id, matchedConst._id]
          : [dist.stateId!, dist._id];
        return {
          _id: mId,
          code: buildCode('MND', name, m._id),
          name,
          slug: toSlug(name, m._id),
          type: 'mandal' as const,
          parentId: matchedConst ? matchedConst._id : dist._id,
          stateId: dist.stateId,
          districtId: dist._id,
          constituencyId: matchedConst?._id,
          ancestors,
          isActive: true,
          centerId: m.center ? new mongoose.Types.ObjectId(String(m.center)) : undefined
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    const byId = new Map<string, ResolvedLocationRecord>();
    for (const s of states) byId.set(String(s._id), s);
    for (const d of districts) byId.set(String(d._id), d);
    for (const c of constituencies) byId.set(String(c._id), c);
    for (const m of mandals) byId.set(String(m._id), m);

    const districtsByState = new Map<string, ResolvedLocationRecord[]>();
    for (const d of districts) {
      const k = String(d.stateId);
      const list = districtsByState.get(k) ?? [];
      list.push(d);
      districtsByState.set(k, list);
    }

    const constituenciesByDistrict = new Map<string, ResolvedLocationRecord[]>();
    const constituenciesByState = new Map<string, ResolvedLocationRecord[]>();
    for (const c of constituencies) {
      const dk = String(c.districtId);
      const dList = constituenciesByDistrict.get(dk) ?? [];
      dList.push(c);
      constituenciesByDistrict.set(dk, dList);

      const sk = String(c.stateId);
      const sList = constituenciesByState.get(sk) ?? [];
      sList.push(c);
      constituenciesByState.set(sk, sList);
    }

    const mandalsByConstituency = new Map<string, ResolvedLocationRecord[]>();
    const mandalsByDistrict = new Map<string, ResolvedLocationRecord[]>();
    const centerMap = new Map<string, mongoose.Types.ObjectId>();
    const centersByStateMap = new Map<string, Map<string, mongoose.Types.ObjectId>>();
    const mandalIdsByState = new Map<string, mongoose.Types.ObjectId[]>();
    const allMandalIds: mongoose.Types.ObjectId[] = [];

    for (const m of mandals) {
      allMandalIds.push(m._id);
      if (m.constituencyId) {
        const ck = String(m.constituencyId);
        const cList = mandalsByConstituency.get(ck) ?? [];
        cList.push(m);
        mandalsByConstituency.set(ck, cList);
      }
      const dk = String(m.districtId);
      const dList = mandalsByDistrict.get(dk) ?? [];
      dList.push(m);
      mandalsByDistrict.set(dk, dList);

      const sk = String(m.stateId);
      const sMandals = mandalIdsByState.get(sk) ?? [];
      sMandals.push(m._id);
      mandalIdsByState.set(sk, sMandals);

      if (m.centerId) {
        centerMap.set(String(m.centerId), m.centerId);
        const sc = centersByStateMap.get(sk) ?? new Map();
        sc.set(String(m.centerId), m.centerId);
        centersByStateMap.set(sk, sc);
      }
    }

    const centersByState = new Map<string, mongoose.Types.ObjectId[]>();
    for (const [sk, mp] of centersByStateMap.entries()) {
      centersByState.set(sk, Array.from(mp.values()));
    }

    treeCache = {
      dbKey,
      loadedAt: Date.now(),
      hasMeeBuddyCollections: true,
      states,
      districts,
      constituencies,
      mandals,
      byId,
      districtsByState,
      constituenciesByDistrict,
      constituenciesByState,
      mandalsByConstituency,
      mandalsByDistrict,
      allCenters: Array.from(centerMap.values()),
      centersByState,
      mandalIdsByState,
      allMandalIds
    };
    return treeCache;
  })().finally(() => {
    treeLoadPromise = null;
  });

  return treeLoadPromise;
}

function mergeLocations(
  primary: ResolvedLocationRecord[],
  extras: ResolvedLocationRecord[]
): LocationDto[] {
  const seen = new Set<string>();
  const out: LocationDto[] = [];
  for (const item of [...primary, ...extras]) {
    const id = String(item._id);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(toLocationDto(item));
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function rawVillageToRecord(
  v: { _id?: unknown; name?: unknown; mandal?: unknown; status?: unknown },
  mandal: ResolvedLocationRecord | undefined
): ResolvedLocationRecord {
  const vId = new mongoose.Types.ObjectId(String(v._id));
  const name = String(v.name ?? '').trim() || 'Village';
  const mandalId = mandal?._id ?? (v.mandal ? new mongoose.Types.ObjectId(String(v.mandal)) : undefined);
  return {
    _id: vId,
    code: buildCode('VLG', name, v._id),
    name,
    slug: toSlug(name, v._id),
    type: 'village_town',
    parentId: mandalId ?? null,
    stateId: mandal?.stateId,
    districtId: mandal?.districtId,
    constituencyId: mandal?.constituencyId,
    mandalId,
    ancestors: mandal ? [...mandal.ancestors, mandal._id] : mandalId ? [mandalId] : [],
    isActive: v.status !== 'deleted'
  };
}

export async function listStates(): Promise<LocationDto[]> {
  const [tree, custom] = await Promise.all([
    loadMeeBuddyTree(),
    Location.find({ type: 'state', isActive: true }).sort({ name: 1 }).lean()
  ]);
  if (!tree.hasMeeBuddyCollections) {
    return custom.map(toLocationDto);
  }
  return mergeLocations(tree.states, custom.map(normalizeCustomDoc));
}

export async function listDistricts(filter: {
  stateId?: string;
  stateCode?: string;
}): Promise<LocationDto[]> {
  const tree = await loadMeeBuddyTree();
  let stateObjectId: mongoose.Types.ObjectId | undefined;

  if (filter.stateId) {
    stateObjectId = new mongoose.Types.ObjectId(filter.stateId);
  } else if (filter.stateCode) {
    const targetCode = filter.stateCode.toUpperCase();
    const fromTree = tree.states.find((s) => s.code === targetCode);
    if (fromTree) {
      stateObjectId = fromTree._id;
    } else {
      const state = await Location.findOne({
        type: 'state',
        code: targetCode,
        isActive: true
      })
        .select('_id')
        .lean();
      if (!state) return [];
      stateObjectId = state._id as mongoose.Types.ObjectId;
    }
  }

  const query: Record<string, unknown> = { type: 'district', isActive: true };
  if (stateObjectId) {
    query.stateId = stateObjectId;
  }
  const custom = await Location.find(query).sort({ name: 1 }).lean();

  if (!tree.hasMeeBuddyCollections) {
    return custom.map(toLocationDto);
  }

  const treeMatches = stateObjectId
    ? tree.districtsByState.get(String(stateObjectId)) ?? []
    : tree.districts;
  return mergeLocations(treeMatches, custom.map(normalizeCustomDoc));
}

export async function listConstituencies(filter: {
  stateId?: string;
  districtId?: string;
}): Promise<LocationDto[]> {
  const tree = await loadMeeBuddyTree();
  const query: Record<string, unknown> = { type: 'constituency', isActive: true };
  if (filter.districtId) {
    query.districtId = new mongoose.Types.ObjectId(filter.districtId);
  } else if (filter.stateId) {
    query.stateId = new mongoose.Types.ObjectId(filter.stateId);
  }
  const custom = await Location.find(query).sort({ name: 1 }).lean();

  if (!tree.hasMeeBuddyCollections) {
    return custom.map(toLocationDto);
  }

  let treeMatches: ResolvedLocationRecord[] = tree.constituencies;
  if (filter.districtId) {
    treeMatches = tree.constituenciesByDistrict.get(filter.districtId) ?? [];
  } else if (filter.stateId) {
    treeMatches = tree.constituenciesByState.get(filter.stateId) ?? [];
  }
  return mergeLocations(treeMatches, custom.map(normalizeCustomDoc));
}

export async function listMandals(filter: {
  districtId?: string;
  constituencyId?: string;
}): Promise<LocationDto[]> {
  const tree = await loadMeeBuddyTree();
  const query: Record<string, unknown> = { type: 'mandal', isActive: true };
  if (filter.constituencyId) {
    query.constituencyId = new mongoose.Types.ObjectId(filter.constituencyId);
  } else if (filter.districtId) {
    query.districtId = new mongoose.Types.ObjectId(filter.districtId);
  }
  const custom = await Location.find(query).sort({ name: 1 }).lean();

  if (!tree.hasMeeBuddyCollections) {
    return custom.map(toLocationDto);
  }

  let treeMatches: ResolvedLocationRecord[] = tree.mandals;
  if (filter.constituencyId) {
    treeMatches = tree.mandalsByConstituency.get(filter.constituencyId) ?? [];
  } else if (filter.districtId) {
    treeMatches = tree.mandalsByDistrict.get(filter.districtId) ?? [];
  }
  return mergeLocations(treeMatches, custom.map(normalizeCustomDoc));
}

export async function listVillages(filter: {
  mandalId?: string;
  districtId?: string;
}): Promise<LocationDto[]> {
  const tree = await loadMeeBuddyTree();
  const query: Record<string, unknown> = { type: 'village_town', isActive: true };
  if (filter.mandalId) {
    query.mandalId = new mongoose.Types.ObjectId(filter.mandalId);
  } else if (filter.districtId) {
    query.districtId = new mongoose.Types.ObjectId(filter.districtId);
  }

  const customPromise = Location.find(query).sort({ name: 1 }).lean();

  if (!tree.hasMeeBuddyCollections || !mongoose.connection.db) {
    const custom = await customPromise;
    return custom.map(toLocationDto);
  }

  const db = mongoose.connection.db;
  let treeVillages: ResolvedLocationRecord[] = [];

  if (filter.mandalId) {
    const mandalObjId = new mongoose.Types.ObjectId(filter.mandalId);
    const mandal = tree.byId.get(filter.mandalId);
    let raw = await db
      .collection('villages')
      .find({
        ...(mandal?.centerId ? { center: mandal.centerId } : {}),
        mandal: mandalObjId,
        status: { $ne: 'deleted' }
      })
      .project({ _id: 1, name: 1, mandal: 1, status: 1 })
      .sort({ name: 1 })
      .toArray();

    if (raw.length === 0 && mandal?.centerId) {
      raw = await db
        .collection('villages')
        .find({ mandal: mandalObjId, status: { $ne: 'deleted' } })
        .project({ _id: 1, name: 1, mandal: 1, status: 1 })
        .sort({ name: 1 })
        .toArray();
    }

    treeVillages = raw
      .filter((v) => v.name)
      .map((v) => rawVillageToRecord(v, mandal ?? tree.byId.get(String(v.mandal))));
  } else if (filter.districtId) {
    const mandals = tree.mandalsByDistrict.get(filter.districtId) ?? [];
    if (mandals.length > 0) {
      const mIds = mandals.map((m) => m._id);
      const centers = Array.from(
        new Set(mandals.map((m) => m.centerId).filter((c): c is mongoose.Types.ObjectId => Boolean(c)))
      );
      const raw = await db
        .collection('villages')
        .find({
          ...(centers.length > 0 ? { center: { $in: centers } } : {}),
          mandal: { $in: mIds },
          status: { $ne: 'deleted' }
        })
        .project({ _id: 1, name: 1, mandal: 1, status: 1 })
        .sort({ name: 1 })
        .limit(500)
        .toArray();
      treeVillages = raw
        .filter((v) => v.name)
        .map((v) => rawVillageToRecord(v, tree.byId.get(String(v.mandal))));
    }
  }

  const custom = await customPromise;
  return mergeLocations(treeVillages, custom.map(normalizeCustomDoc));
}

export async function searchLocations(params: {
  q: string;
  type?: LocationLevel;
  stateId?: string;
  limit: number;
}): Promise<LocationDto[]> {
  const tree = await loadMeeBuddyTree();
  const escaped = escapeRegExp(params.q.trim());
  const regex = new RegExp(escaped, 'i');

  const query: Record<string, unknown> = {
    isActive: true,
    name: regex
  };
  if (params.type) query.type = params.type;
  if (params.stateId) query.stateId = new mongoose.Types.ObjectId(params.stateId);

  const customDocs = await Location.find(query)
    .sort({ name: 1 })
    .limit(params.limit)
    .lean();

  if (!tree.hasMeeBuddyCollections || !mongoose.connection.db) {
    return customDocs.map(toLocationDto);
  }

  const pool: ResolvedLocationRecord[] = [];
  const matchesState = (item: ResolvedLocationRecord) =>
    !params.stateId ||
    String(item._id) === params.stateId ||
    String(item.stateId) === params.stateId;

  if (!params.type || params.type === 'state') {
    pool.push(...tree.states.filter((s) => regex.test(s.name) && matchesState(s)));
  }
  if (!params.type || params.type === 'district') {
    pool.push(...tree.districts.filter((d) => regex.test(d.name) && matchesState(d)));
  }
  if (!params.type || params.type === 'constituency') {
    pool.push(...tree.constituencies.filter((c) => regex.test(c.name) && matchesState(c)));
  }
  if (!params.type || params.type === 'mandal') {
    pool.push(...tree.mandals.filter((m) => regex.test(m.name) && matchesState(m)));
  }

  let villageMatches: ResolvedLocationRecord[] = [];
  if ((!params.type || params.type === 'village_town') && pool.length < params.limit) {
    const db = mongoose.connection.db;
    const remaining = params.limit - pool.length;
    const centers = params.stateId
      ? tree.centersByState.get(params.stateId) ?? []
      : tree.allCenters;
    const mandalIds = params.stateId
      ? tree.mandalIdsByState.get(params.stateId) ?? []
      : tree.allMandalIds;

    if (mandalIds.length > 0) {
      const rawVillages = await db
        .collection('villages')
        .find({
          ...(centers.length > 0 ? { center: { $in: centers } } : {}),
          mandal: { $in: mandalIds },
          status: { $ne: 'deleted' },
          name: regex
        })
        .project({ _id: 1, name: 1, mandal: 1, status: 1 })
        .sort({ name: 1 })
        .limit(remaining)
        .toArray();
      villageMatches = rawVillages
        .filter((v) => v.name)
        .map((v) => rawVillageToRecord(v, tree.byId.get(String(v.mandal))));
    }
  }

  const combined = mergeLocations(
    [...pool, ...villageMatches],
    customDocs.map(normalizeCustomDoc)
  );
  const qLower = params.q.trim().toLowerCase();
  combined.sort((a, b) => {
    const aStarts = a.name.toLowerCase().startsWith(qLower) ? 0 : 1;
    const bStarts = b.name.toLowerCase().startsWith(qLower) ? 0 : 1;
    if (aStarts !== bStarts) return aStarts - bStarts;
    return a.name.localeCompare(b.name);
  });
  return combined.slice(0, params.limit);
}

export async function resolveLocationsByIds(
  ids: string[],
  options: { includeInactive?: boolean } = {}
): Promise<Map<string, ResolvedLocationRecord>> {
  const uniqueIds = Array.from(new Set(ids.filter((id) => mongoose.isValidObjectId(id))));
  const result = new Map<string, ResolvedLocationRecord>();
  if (uniqueIds.length === 0) return result;

  const tree = await loadMeeBuddyTree();
  const missingIds: mongoose.Types.ObjectId[] = [];

  for (const id of uniqueIds) {
    const inTree = tree.hasMeeBuddyCollections ? tree.byId.get(id) : undefined;
    if (inTree) {
      result.set(id, inTree);
    } else {
      missingIds.push(new mongoose.Types.ObjectId(id));
    }
  }

  if (missingIds.length === 0) return result;

  const customDocs = await Location.find({
    _id: { $in: missingIds },
    ...(options.includeInactive ? {} : { isActive: true })
  }).lean();
  for (const doc of customDocs) {
    result.set(String(doc._id), normalizeCustomDoc(doc));
  }

  const stillMissing = missingIds.filter((id) => !result.has(String(id)));
  if (stillMissing.length > 0 && tree.hasMeeBuddyCollections && mongoose.connection.db) {
    const db = mongoose.connection.db;
    const rawVillages = await db
      .collection('villages')
      .find({
        _id: { $in: stillMissing },
        ...(options.includeInactive ? {} : { status: { $ne: 'deleted' } })
      })
      .project({ _id: 1, name: 1, mandal: 1, status: 1 })
      .toArray();

    for (const v of rawVillages) {
      const mandal = v.mandal ? tree.byId.get(String(v.mandal)) : undefined;
      if (mandal || options.includeInactive) {
        result.set(String(v._id), rawVillageToRecord(v, mandal));
      }
    }
  }

  return result;
}

export async function resolveActiveLocationById(
  id: string
): Promise<ResolvedLocationRecord | null> {
  if (!mongoose.isValidObjectId(id)) return null;
  const map = await resolveLocationsByIds([id]);
  return map.get(id) ?? null;
}

export async function getLocationWithHierarchy(id: string) {
  const doc = await resolveActiveLocationById(id);
  if (!doc) {
    throw new NotFoundError('Location not found', 'LOCATION_NOT_FOUND');
  }

  const ancestorIds = (doc.ancestors || []).map((a) => String(a));
  const ancestorMap = await resolveLocationsByIds(ancestorIds);
  const orderedAncestors = ancestorIds
    .map((aid) => ancestorMap.get(aid))
    .filter((item): item is ResolvedLocationRecord => Boolean(item))
    .map(toLocationDto);

  return {
    location: toLocationDto(doc),
    ancestors: orderedAncestors
  };
}

export async function getGeographicStats() {
  const tree = await loadMeeBuddyTree();
  const [
    customStates,
    customDistricts,
    customConstituencies,
    customMandals,
    customVillages
  ] = await Promise.all([
    Location.countDocuments({ type: 'state', isActive: true }),
    Location.countDocuments({ type: 'district', isActive: true }),
    Location.countDocuments({ type: 'constituency', isActive: true }),
    Location.countDocuments({ type: 'mandal', isActive: true }),
    Location.countDocuments({ type: 'village_town', isActive: true })
  ]);

  if (!tree.hasMeeBuddyCollections || !mongoose.connection.db) {
    return {
      statesCount: customStates,
      districtsCount: customDistricts,
      constituenciesCount: customConstituencies,
      mandalsCount: customMandals,
      villagesCount: customVillages
    };
  }

  if (tree.villagesCount === undefined) {
    const db = mongoose.connection.db;
    tree.villagesCount =
      tree.allMandalIds.length > 0
        ? await db.collection('villages').countDocuments({
            ...(tree.allCenters.length > 0 ? { center: { $in: tree.allCenters } } : {}),
            mandal: { $in: tree.allMandalIds },
            status: { $ne: 'deleted' }
          })
        : 0;
  }

  return {
    statesCount: tree.states.length + customStates,
    districtsCount: tree.districts.length + customDistricts,
    constituenciesCount: tree.constituencies.length + customConstituencies,
    mandalsCount: tree.mandals.length + customMandals,
    villagesCount: tree.villagesCount + customVillages
  };
}

export async function getStateCoverageSummary() {
  const tree = await loadMeeBuddyTree();
  const customStates = await Location.find({ type: 'state', isActive: true })
    .select('_id code name')
    .sort({ name: 1 })
    .lean();

  if (!tree.hasMeeBuddyCollections) {
    const distCounts = await Location.aggregate([
      { $match: { type: 'district', isActive: true } },
      { $group: { _id: '$stateId', count: { $sum: 1 } } }
    ]);
    const distMap = new Map(
      distCounts.map((d: { _id: unknown; count: number }) => [String(d._id), d.count])
    );
    return {
      states: customStates.map((s) => ({
        stateId: String(s._id),
        code: s.code,
        name: s.name,
        districtsCount: distMap.get(String(s._id)) ?? 0
      }))
    };
  }

  const customDistCounts = await Location.aggregate([
    { $match: { type: 'district', isActive: true } },
    { $group: { _id: '$stateId', count: { $sum: 1 } } }
  ]);
  const customDistMap = new Map(
    customDistCounts.map((d: { _id: unknown; count: number }) => [String(d._id), d.count])
  );

  const statesById = new Map<string, { stateId: string; code: string; name: string; districtsCount: number }>();
  for (const s of tree.states) {
    const sid = String(s._id);
    statesById.set(sid, {
      stateId: sid,
      code: s.code,
      name: s.name,
      districtsCount:
        (tree.districtsByState.get(sid)?.length ?? 0) + (customDistMap.get(sid) ?? 0)
    });
  }
  for (const s of customStates) {
    const sid = String(s._id);
    if (!statesById.has(sid)) {
      statesById.set(sid, {
        stateId: sid,
        code: s.code,
        name: s.name,
        districtsCount: customDistMap.get(sid) ?? 0
      });
    }
  }

  return {
    states: Array.from(statesById.values()).sort((a, b) => a.name.localeCompare(b.name))
  };
}

export async function listLocationsForAdminView(filters: {
  type?: LocationLevel;
  parentId?: string;
  q?: string;
  page: number;
  limit: number;
}) {
  const tree = await loadMeeBuddyTree();
  const skip = (filters.page - 1) * filters.limit;

  if (!tree.hasMeeBuddyCollections) {
    const query: Record<string, unknown> = {};
    if (filters.type) query.type = filters.type;
    if (filters.parentId) query.parentId = new mongoose.Types.ObjectId(filters.parentId);
    if (filters.q && filters.q.trim()) {
      const regex = new RegExp(escapeRegExp(filters.q.trim()), 'i');
      query.$or = [{ name: regex }, { code: regex }];
    }

    const [docs, total] = await Promise.all([
      Location.find(query)
        .sort({ type: 1, name: 1 })
        .skip(skip)
        .limit(filters.limit)
        .lean(),
      Location.countDocuments(query)
    ]);

    return {
      items: docs.map((loc) => ({
        id: String(loc._id),
        code: loc.code,
        name: loc.name,
        slug: loc.slug,
        type: loc.type,
        parentId: loc.parentId ? String(loc.parentId) : null,
        isActive: loc.isActive
      })),
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
      }
    };
  }

  const regex = filters.q?.trim() ? new RegExp(escapeRegExp(filters.q.trim()), 'i') : null;

  if (filters.type === 'village_town' && mongoose.connection.db) {
    const db = mongoose.connection.db;
    const villageFilter: Record<string, unknown> = {
      status: { $ne: 'deleted' },
      ...(tree.allCenters.length > 0 ? { center: { $in: tree.allCenters } } : {}),
      mandal: filters.parentId
        ? new mongoose.Types.ObjectId(filters.parentId)
        : { $in: tree.allMandalIds },
      ...(regex ? { name: regex } : {})
    };
    const [raw, total] = await Promise.all([
      db
        .collection('villages')
        .find(villageFilter)
        .project({ _id: 1, name: 1, mandal: 1, status: 1 })
        .sort({ name: 1 })
        .skip(skip)
        .limit(filters.limit)
        .toArray(),
      db.collection('villages').countDocuments(villageFilter)
    ]);
    const items = raw.map((v) => {
      const rec = rawVillageToRecord(v, tree.byId.get(String(v.mandal)));
      return {
        id: String(rec._id),
        code: rec.code,
        name: rec.name,
        slug: rec.slug,
        type: rec.type,
        parentId: rec.parentId ? String(rec.parentId) : null,
        isActive: rec.isActive
      };
    });
    return {
      items,
      pagination: {
        page: filters.page,
        limit: filters.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / filters.limit)
      }
    };
  }

  const customDocs = await Location.find({
    ...(filters.type ? { type: filters.type } : {}),
    ...(filters.parentId ? { parentId: new mongoose.Types.ObjectId(filters.parentId) } : {}),
    ...(regex ? { $or: [{ name: regex }, { code: regex }] } : {})
  }).lean();

  let combined: ResolvedLocationRecord[] = [];
  if (!filters.type || filters.type === 'state') combined.push(...tree.states);
  if (!filters.type || filters.type === 'district') combined.push(...tree.districts);
  if (!filters.type || filters.type === 'constituency') combined.push(...tree.constituencies);
  if (!filters.type || filters.type === 'mandal') combined.push(...tree.mandals);
  combined.push(...customDocs.map(normalizeCustomDoc));

  if (filters.parentId) {
    combined = combined.filter((item) => String(item.parentId) === filters.parentId);
  }
  if (regex) {
    combined = combined.filter((item) => regex.test(item.name) || regex.test(item.code));
  }

  const dedupedMap = new Map<string, ResolvedLocationRecord>();
  for (const item of combined) {
    dedupedMap.set(String(item._id), item);
  }
  const sorted = Array.from(dedupedMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  const paged = sorted.slice(skip, skip + filters.limit);

  return {
    items: paged.map((loc) => ({
      id: String(loc._id),
      code: loc.code,
      name: loc.name,
      slug: loc.slug,
      type: loc.type,
      parentId: loc.parentId ? String(loc.parentId) : null,
      isActive: loc.isActive
    })),
    pagination: {
      page: filters.page,
      limit: filters.limit,
      total: sorted.length,
      totalPages: sorted.length === 0 ? 0 : Math.ceil(sorted.length / filters.limit)
    }
  };
}
