-- 재학생 인증 (PRD-008, ADR-007). 추가만 한다.

-- CreateEnum
CREATE TYPE "student_verification_method" AS ENUM ('portal', 'sju_email');

-- CreateEnum
CREATE TYPE "email_verification_purpose" AS ENUM ('signup', 'student_email');

-- AlterTable
ALTER TABLE "email_verifications" ADD COLUMN     "purpose" "email_verification_purpose" NOT NULL DEFAULT 'signup',
ADD COLUMN     "target_email" TEXT;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "sju_email" TEXT,
ADD COLUMN     "student_id_hash" TEXT,
ADD COLUMN     "student_verification_method" "student_verification_method",
ADD COLUMN     "student_verified_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE UNIQUE INDEX "users_student_id_hash_key" ON "users"("student_id_hash");

-- CreateIndex
CREATE UNIQUE INDEX "users_sju_email_key" ON "users"("sju_email");

-- 데이터 이전: 지금까지 @sju.ac.kr 메일로 가입해 메일 인증을 마친 계정은 학교 메일 방식으로 재학생 인증된 것으로 본다.
-- (탈퇴 계정은 email이 deleted+<id>@invalid 라서 걸리지 않는다. users.email이 UNIQUE라 sju_email 충돌도 없다.)
UPDATE "users"
SET "sju_email" = "email",
    "student_verified_at" = "email_verified_at",
    "student_verification_method" = 'sju_email'
WHERE "email_verified_at" IS NOT NULL
  AND "deleted_at" IS NULL
  AND "email" LIKE '%@sju.ac.kr';
