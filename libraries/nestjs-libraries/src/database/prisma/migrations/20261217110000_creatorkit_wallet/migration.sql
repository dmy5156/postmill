-- CreateTable
CREATE TABLE "AiWalletEntry" (
    "event" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "cycle" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "included" INTEGER NOT NULL,
    "purchased" INTEGER NOT NULL,
    "exposure" INTEGER NOT NULL,
    "version" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiWalletEntry_pkey" PRIMARY KEY ("event")
);

-- CreateTable
CREATE TABLE "AiWalletPurchase" (
    "paymentId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "credits" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiWalletPurchase_pkey" PRIMARY KEY ("paymentId")
);

-- CreateTable
CREATE TABLE "AiWalletPrice" (
    "version" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "input" INTEGER NOT NULL,
    "output" INTEGER NOT NULL,
    "fixed" INTEGER NOT NULL,

    CONSTRAINT "AiWalletPrice_pkey" PRIMARY KEY ("version","model")
);

-- CreateTable
CREATE TABLE "AiWalletReservation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "cycle" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "included" INTEGER NOT NULL,
    "purchased" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiWalletReservation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiWalletUsage" (
    "reservationId" TEXT NOT NULL,
    "evidence" TEXT NOT NULL,
    "input" INTEGER NOT NULL,
    "output" INTEGER NOT NULL,
    "charged" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiWalletUsage_pkey" PRIMARY KEY ("reservationId")
);

-- CreateIndex
CREATE INDEX "AiWalletEntry_organizationId_cycle_idx" ON "AiWalletEntry"("organizationId", "cycle");

-- CreateIndex
CREATE INDEX "AiWalletEntry_cycle_idx" ON "AiWalletEntry"("cycle");

-- CreateIndex
CREATE INDEX "AiWalletReservation_createdAt_idx" ON "AiWalletReservation"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiWalletReservation_organizationId_requestId_key" ON "AiWalletReservation"("organizationId", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "AiWalletUsage_evidence_key" ON "AiWalletUsage"("evidence");

-- AddForeignKey
ALTER TABLE "AiWalletReservation" ADD CONSTRAINT "AiWalletReservation_version_model_fkey" FOREIGN KEY ("version", "model") REFERENCES "AiWalletPrice"("version", "model") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiWalletUsage" ADD CONSTRAINT "AiWalletUsage_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "AiWalletReservation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Corrections must be new events. A crash leaves an unmatched reservation.
CREATE FUNCTION wallet_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Managed AI accounting records are append-only';
END;
$$;

DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['AiWalletEntry','AiWalletPurchase','AiWalletPrice','AiWalletReservation','AiWalletUsage']
  LOOP
    EXECUTE format('CREATE TRIGGER wallet_immutable BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION wallet_append_only()', tbl);
  END LOOP;
END;
$$;
