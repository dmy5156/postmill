-- CreateTable
CREATE TABLE "InrCheckout" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "openOrg" TEXT,
    "vendorId" TEXT,
    "url" TEXT,
    "sku" TEXT NOT NULL,
    "paise" INTEGER NOT NULL,
    "planId" TEXT,
    "tier" "SubscriptionTier",
    "period" TEXT,
    "credits" INTEGER NOT NULL,
    "closed" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InrCheckout_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InrReceipt" (
    "paymentId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "checkoutId" TEXT NOT NULL,
    "paidThrough" TIMESTAMP(3),
    "refunded" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InrReceipt_pkey" PRIMARY KEY ("paymentId")
);

-- CreateIndex
CREATE UNIQUE INDEX "InrCheckout_openOrg_key" ON "InrCheckout"("openOrg");

-- CreateIndex
CREATE UNIQUE INDEX "InrCheckout_vendorId_key" ON "InrCheckout"("vendorId");

-- CreateIndex
CREATE INDEX "InrCheckout_organizationId_idx" ON "InrCheckout"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "InrReceipt_orderId_key" ON "InrReceipt"("orderId");

-- CreateIndex
CREATE INDEX "InrReceipt_checkoutId_idx" ON "InrReceipt"("checkoutId");

-- AddForeignKey
ALTER TABLE "InrReceipt" ADD CONSTRAINT "InrReceipt_checkoutId_fkey" FOREIGN KEY ("checkoutId") REFERENCES "InrCheckout"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
