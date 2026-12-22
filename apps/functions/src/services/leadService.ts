import type { LeadDto } from '@instaauto/shared';
import { prisma } from '../lib/prisma';
import { ApiError } from '../middleware/errors';
import { getEffectivePlan } from './entitlementService';
import { toCsv } from '../utils/csv';

const LIST_LIMIT = 200;
const EXPORT_MAX_ROWS = 10_000;

async function findLeads(userId: string, take: number): Promise<LeadDto[]> {
  const leads = await prisma.lead.findMany({
    where: { instagramAccount: { userId } },
    include: { automation: { select: { name: true } } },
    orderBy: { createdAt: 'desc' },
    take,
  });
  return leads.map((lead) => ({
    id: lead.id,
    username: lead.username,
    email: lead.email,
    phone: lead.phone,
    automationName: lead.automation?.name ?? null,
    createdAt: lead.createdAt.toISOString(),
  }));
}

/** The newest leads. Older ones are in the CSV. */
export function listLeads(userId: string): Promise<LeadDto[]> {
  return findLeads(userId, LIST_LIMIT);
}

export async function deleteLead(userId: string, id: string): Promise<void> {
  const { count } = await prisma.lead.deleteMany({
    where: { id, instagramAccount: { userId } },
  });
  if (count === 0) throw ApiError.notFound('Lead not found');
}

export async function exportLeadsCsv(userId: string): Promise<string> {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (getEffectivePlan(user) !== 'BUSINESS') {
    throw ApiError.forbidden('CSV export is included in the Business plan. Upgrade to use it.');
  }
  const leads = await findLeads(userId, EXPORT_MAX_ROWS);
  return toCsv([
    ['Username', 'Email', 'Phone', 'Automation', 'Collected at'],
    ...leads.map((l) => [l.username, l.email, l.phone, l.automationName, l.createdAt]),
  ]);
}
