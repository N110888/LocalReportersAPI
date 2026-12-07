import type { Request, Response } from 'express';
import type { LocationLevel } from '../constants/locations';
import * as locationService from '../services/location.service';

export async function listStatesHandler(_req: Request, res: Response): Promise<void> {
  const states = await locationService.listStates();
  res.status(200).json({ success: true, data: { items: states } });
}

export async function listDistrictsHandler(req: Request, res: Response): Promise<void> {
  const { stateId, stateCode } = req.query as {
    stateId?: string;
    stateCode?: string;
  };
  const districts = await locationService.listDistricts({ stateId, stateCode });
  res.status(200).json({ success: true, data: { items: districts } });
}

export async function listConstituenciesHandler(req: Request, res: Response): Promise<void> {
  const { stateId, districtId } = req.query as {
    stateId?: string;
    districtId?: string;
  };
  const constituencies = await locationService.listConstituencies({ stateId, districtId });
  res.status(200).json({ success: true, data: { items: constituencies } });
}

export async function listMandalsHandler(req: Request, res: Response): Promise<void> {
  const { districtId, constituencyId } = req.query as {
    districtId?: string;
    constituencyId?: string;
  };
  const mandals = await locationService.listMandals({ districtId, constituencyId });
  res.status(200).json({ success: true, data: { items: mandals } });
}

export async function listVillagesHandler(req: Request, res: Response): Promise<void> {
  const { mandalId, districtId } = req.query as {
    mandalId?: string;
    districtId?: string;
  };
  const villages = await locationService.listVillages({ mandalId, districtId });
  res.status(200).json({ success: true, data: { items: villages } });
}

export async function searchLocationsHandler(req: Request, res: Response): Promise<void> {
  const { q, type, stateId, limit } = req.query as unknown as {
    q: string;
    type?: LocationLevel;
    stateId?: string;
    limit: number;
  };
  const items = await locationService.searchLocations({ q, type, stateId, limit });
  res.status(200).json({ success: true, data: { items } });
}

export async function getLocationByIdHandler(req: Request, res: Response): Promise<void> {
  const { id } = req.params as { id: string };
  const result = await locationService.getLocationWithHierarchy(id);
  res.status(200).json({ success: true, data: result });
}
