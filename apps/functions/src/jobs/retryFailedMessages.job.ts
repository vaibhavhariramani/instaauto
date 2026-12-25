import { recheckEditedComments } from '../services/automationEngine';
import { retryDueMessages } from '../services/dmService';
import { sendDueFollowUps } from '../services/flowService';
import { logger } from '../lib/logger';

/**
 * Runs every 5 minutes: comments edited after posting, failed DMs due for another try, and
 * follow-ups that have come due.
 */
export async function runRetryFailedMessages(): Promise<void> {
  const edited = await recheckEditedComments();
  const retries = await retryDueMessages(100);
  const followUps = await sendDueFollowUps(100);
  logger.info(
    { editedCommentsAnswered: edited.answered, ...retries, followUpsSent: followUps.sent },
    'retryFailedMessages job complete',
  );
}
