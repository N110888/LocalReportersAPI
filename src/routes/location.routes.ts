import { Router } from 'express';
import { z } from 'zod';
import { LOCATION_LEVELS } from '../constants/locations';
import {
  getLocationByIdHandler,
  listConstituenciesHandler,
  listDistrictsHandler,
  listMandalsHandler,
  listStatesHandler,
  listVillagesHandler,
  searchLocationsHandler
} from '../controllers/location.controller';
import { validateRequest } from '../middlewares/validate';
import { asyncHandler } from '../utils/asyncHandler';

const objectIdString = z.string().regex(/^[0-9a-fA-F]{24}$/, 'Invalid location ID');

const districtsQuerySchema = z.object({
  stateId: objectIdString.optional(),
  stateCode: z.string().trim().min(2).max(20).optional()
});

const constituenciesQuerySchema = z.object({
  stateId: objectIdString.optional(),
  districtId: objectIdString.optional()
});

const mandalsQuerySchema = z.object({
  districtId: objectIdString.optional(),
  constituencyId: objectIdString.optional()
});

const villagesQuerySchema = z.object({
  mandalId: objectIdString.optional(),
  districtId: objectIdString.optional()
});

const searchQuerySchema = z.object({
  q: z.string().trim().min(2).max(60),
  type: z.enum(LOCATION_LEVELS).optional(),
  stateId: objectIdString.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20)
});

const idParamsSchema = z.object({
  id: objectIdString
});

export const locationRouter = Router();

locationRouter.get('/states', asyncHandler(listStatesHandler));
locationRouter.get(
  '/districts',
  validateRequest({ query: districtsQuerySchema }),
  asyncHandler(listDistrictsHandler)
);
locationRouter.get(
  '/constituencies',
  validateRequest({ query: constituenciesQuerySchema }),
  asyncHandler(listConstituenciesHandler)
);
locationRouter.get(
  '/mandals',
  validateRequest({ query: mandalsQuerySchema }),
  asyncHandler(listMandalsHandler)
);
locationRouter.get(
  '/villages',
  validateRequest({ query: villagesQuerySchema }),
  asyncHandler(listVillagesHandler)
);
locationRouter.get(
  '/search',
  validateRequest({ query: searchQuerySchema }),
  asyncHandler(searchLocationsHandler)
);
locationRouter.get(
  '/:id',
  validateRequest({ params: idParamsSchema }),
  asyncHandler(getLocationByIdHandler)
);
