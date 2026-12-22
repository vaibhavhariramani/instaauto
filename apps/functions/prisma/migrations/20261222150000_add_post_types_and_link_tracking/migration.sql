-- CreateEnum
CREATE TYPE "PostType" AS ENUM ('REEL', 'CAROUSEL', 'POST', 'ANY');

-- AlterTable
ALTER TABLE "Automation" ADD COLUMN     "postType" "PostType" NOT NULL DEFAULT 'REEL',
ADD COLUMN     "totalLinkClicks" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "trackLinkClicks" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "TrackedLink" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "firstClickedAt" TIMESTAMP(3),
    "lastClickedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrackedLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TrackedLink_messageId_position_key" ON "TrackedLink"("messageId", "position");

-- AddForeignKey
ALTER TABLE "TrackedLink" ADD CONSTRAINT "TrackedLink_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
