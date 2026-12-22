import { resolveStaleFollowGates } from '../services/flowService';
import { logger } from '../lib/logger';

export async function runResolveStaleFollowGates(): Promise<void> {
  const result = await resolveStaleFollowGates(100);
  logger.info(result, 'resolveStaleFollowGates job complete');
}
