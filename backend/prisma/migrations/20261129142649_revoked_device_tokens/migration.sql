-- CreateTable
CREATE TABLE "RevokedDeviceToken" (
    "tokenHash" TEXT NOT NULL,
    "deviceId" UUID NOT NULL,
    "revokedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RevokedDeviceToken_pkey" PRIMARY KEY ("tokenHash")
);
