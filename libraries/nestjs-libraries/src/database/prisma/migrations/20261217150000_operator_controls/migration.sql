-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "aiPaused" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "approvedPriceVersion" TEXT,
ADD COLUMN     "managedCreditCap" INTEGER;

-- CreateTable
CREATE TABLE "WorkspaceCleanup" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttempt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceCleanup_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WorkspaceCleanup_nextAttempt_idx" ON "WorkspaceCleanup"("nextAttempt");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceCleanup_organizationId_kind_target_key" ON "WorkspaceCleanup"("organizationId", "kind", "target");
