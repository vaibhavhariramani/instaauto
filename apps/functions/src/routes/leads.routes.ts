import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../middleware/asyncHandler';
import * as leadsController from '../controllers/leads.controller';

export const leadsRouter = Router();
leadsRouter.use(requireAuth);

leadsRouter.get('/', asyncHandler(leadsController.list));
leadsRouter.get('/export', asyncHandler(leadsController.exportCsv));
leadsRouter.delete('/:id', asyncHandler(leadsController.remove));
