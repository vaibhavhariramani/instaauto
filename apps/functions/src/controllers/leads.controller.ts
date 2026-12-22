import type { Response } from 'express';
import * as leadService from '../services/leadService';
import type { AuthedRequest } from '../middleware/auth';

export async function list(req: AuthedRequest, res: Response): Promise<void> {
  res.json(await leadService.listLeads(req.userId));
}

export async function exportCsv(req: AuthedRequest, res: Response): Promise<void> {
  const csv = await leadService.exportLeadsCsv(req.userId);
  res.set('Cache-Control', 'no-store');
  res.attachment('instaauto-leads.csv').type('text/csv').send(csv);
}

export async function remove(req: AuthedRequest, res: Response): Promise<void> {
  await leadService.deleteLead(req.userId, req.params.id!);
  res.status(204).send();
}
