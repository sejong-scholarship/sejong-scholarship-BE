// 자격요건 판정 엔진 (순수 함수). Nest·Prisma에 의존하지 않는다.
export { judgeRecord, andState, orState, resultOf, bestResult, summarizeJudgment } from './judge.js';
export type { JudgmentBody } from './judge.js';
export { indexDepartments, loadDepartments } from './departments.js';
export * from './types.js';
export {
  judgeDuplicate,
  normalizeName,
  resolveAmount,
  duplicateRank,
} from './duplicate.js';
export type { DuplicateInput, PublishedRecord } from './duplicate.js';
