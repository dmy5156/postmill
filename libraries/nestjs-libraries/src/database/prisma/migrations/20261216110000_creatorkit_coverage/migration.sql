-- Additive only. No invoice dates can safely be inferred from updatedAt.
ALTER TYPE "SubscriptionTier" ADD VALUE IF NOT EXISTS 'FREE';
ALTER TABLE "Subscription"
  ADD COLUMN "coverageStatus" TEXT NOT NULL DEFAULT 'unverified',
  ADD COLUMN "paidThrough" TIMESTAMP(3),
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "coverageRef" TEXT;
