-- AlterTable
ALTER TABLE "email_verifications" ADD COLUMN     "password_hash" TEXT;

-- AlterTable
ALTER TABLE "refresh_tokens" ADD COLUMN     "replaced_at" TIMESTAMPTZ(6);

-- CreateIndex
CREATE UNIQUE INDEX "scholarship_records_id_notice_id_key" ON "scholarship_records"("id", "notice_id");

-- 손으로 추가 (Prisma 스키마에는 없음 — migrate dev가 지우려 하면 그 줄을 뺀다, ADR-004):
-- 공고의 current_record_id는 반드시 그 공고 자신의 레코드를 가리킨다.
-- MATCH SIMPLE이라 current_record_id가 NULL이면 검사하지 않는다. 삭제·변경은 막는다(NO ACTION) — SET NULL이면 PK id까지 비우려 한다.
ALTER TABLE "notices" ADD CONSTRAINT "notices_current_record_same_notice_fkey" FOREIGN KEY ("current_record_id", "id") REFERENCES "scholarship_records"("id", "notice_id") ON DELETE NO ACTION ON UPDATE NO ACTION;
