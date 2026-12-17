import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import { ApiException } from '../common/api-exception.js';

// 브라우저에만 두는 항목의 키 (스키마 client_only 아래 값들). 어느 깊이에 있어도 서버로 받지 않는다.
const SENSITIVE_KEYS = new Set([
  'client_only',
  'income_bracket',
  'median_income_pct',
  'special_status',
]);

// 스키마 원본은 pipeline 레포 schema/profile.v1.schema.json — BE에는 schemas/ 사본 (README 참고).
// 서버 저장분은 client_only를 뺀 것이므로, 스키마에서 client_only 속성을 제거한 사본으로 검증한다.
function loadSchema(): Record<string, unknown> {
  const raw = JSON.parse(
    readFileSync(
      join(process.cwd(), 'schemas', 'profile.v1.schema.json'),
      'utf8',
    ),
  ) as { properties: Record<string, unknown> } & Record<string, unknown>;
  const { client_only: _clientOnly, ...properties } = raw.properties;
  return { ...raw, properties };
}

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validate = ajv.compile(loadSchema());

function findSensitiveKey(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const found = findSensitiveKey(v);
      if (found) return found;
    }
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEYS.has(k)) return k;
      const found = findSensitiveKey(v);
      if (found) return found;
    }
  }
  return null;
}

function describe(e: ErrorObject): string {
  const where = e.instancePath === '' ? '(root)' : e.instancePath;
  return `${where} ${e.message ?? 'invalid'}`;
}

/** 프로필 본문을 검사한다. 통과하면 그대로 돌려주고, 아니면 400 ApiException. */
export function validateProfile(data: unknown): Record<string, unknown> {
  const sensitive = findSensitiveKey(data);
  if (sensitive) {
    throw new ApiException(
      400,
      'SENSITIVE_FIELD_REJECTED',
      `서버로 보낼 수 없는 항목이 있습니다: ${sensitive} (브라우저에만 저장)`,
    );
  }
  if (!validate(data)) {
    throw new ApiException(
      400,
      'VALIDATION_FAILED',
      (validate.errors ?? []).map(describe).join('; '),
    );
  }
  return data as Record<string, unknown>;
}
