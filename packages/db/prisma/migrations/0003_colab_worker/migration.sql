-- AlterTable
ALTER TABLE "GoogleDriveAccount" ADD COLUMN "colabWorkerUrl" TEXT;
ALTER TABLE "GoogleDriveAccount" ADD COLUMN "encryptedColabSecret" TEXT;

-- AlterTable
ALTER TABLE "TransferJob" ADD COLUMN "workerMode" TEXT NOT NULL DEFAULT 'SERVER';
