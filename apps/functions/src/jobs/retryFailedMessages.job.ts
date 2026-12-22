import { retryDueMessages } from '../services/dmService';
import { sendDueFollowUps } from '../services/flowService';
import { logger } from '../lib/logger';

/** Runs every 5 minutes: failed DMs due for another try, and follow-ups that have come due. */
export async function runRetryFailedMessages(): Promise<void> {
  const retries = await retryDueMessages(100);
  const followUps = await sendDueFollowUps(100);
  logger.info({ ...retries, followUpsSent: followUps.sent }, 'retryFailedMessages job complete');
}
