/*
  Warnings:

  - You are about to drop the column `reportedId` on the `Task` table. All the data in the column will be lost.

*/
-- DropForeignKey
ALTER TABLE "Task" DROP CONSTRAINT "Task_reportedId_fkey";

-- AlterTable
ALTER TABLE "Task" DROP COLUMN "reportedId",
ADD COLUMN     "reporterId" TEXT;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
