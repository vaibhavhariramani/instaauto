import { Router } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import * as linksController from '../controllers/links.controller';

export const linksRouter = Router();

linksRouter.get('/:token', asyncHandler(linksController.follow));
