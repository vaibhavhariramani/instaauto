-- AlterTable
ALTER TABLE "InstagramAccount" ADD COLUMN     "accessLostAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Message" ADD COLUMN     "publicReplyPending" BOOLEAN NOT NULL DEFAULT false;
