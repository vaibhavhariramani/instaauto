-- Additive only: every existing automation keeps the comment trigger and the steps it had.
-- CreateEnum
CREATE TYPE "TriggerType" AS ENUM ('COMMENT', 'STORY_REPLY', 'STORY_MENTION', 'DM');

-- CreateEnum
CREATE TYPE "FlowStage" AS ENUM ('OPENING', 'EMAIL', 'PHONE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "PostType" ADD VALUE 'NEXT';
ALTER TYPE "PostType" ADD VALUE 'STORY';

-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "aiCoverage" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "askEmail" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "askPhone" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "conversationEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "conversationNotes" TEXT,
ADD COLUMN     "emailPrompt" TEXT,
ADD COLUMN     "followAskMessage" TEXT,
ADD COLUMN     "followUpDelayMinutes" INTEGER NOT NULL DEFAULT 60,
ADD COLUMN     "followUpEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "followUpMessage" TEXT,
ADD COLUMN     "nextPostSince" TIMESTAMP(3),
ADD COLUMN     "openingEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "phonePrompt" TEXT,
ADD COLUMN     "reactWithHeart" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "triggerOnAny" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "triggerType" "TriggerType" NOT NULL DEFAULT 'COMMENT';

-- AlterTable
ALTER TABLE "FollowGateState" ADD COLUMN     "invalidAnswers" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "stage" "FlowStage" NOT NULL DEFAULT 'OPENING';

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "followUpDueAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Lead" (
    "id" TEXT NOT NULL,
    "instagramAccountId" TEXT NOT NULL,
    "automationId" TEXT,
    "participantIgUserId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Lead_instagramAccountId_createdAt_idx" ON "Lead"("instagramAccountId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_instagramAccountId_participantIgUserId_key" ON "Lead"("instagramAccountId", "participantIgUserId");

-- CreateIndex
CREATE INDEX "Message_followUpDueAt_idx" ON "Message"("followUpDueAt");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_instagramAccountId_fkey" FOREIGN KEY ("instagramAccountId") REFERENCES "InstagramAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
