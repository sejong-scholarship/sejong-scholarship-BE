import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Department, DepartmentIndex } from './types.js';

export function indexDepartments(list: readonly Department[]): DepartmentIndex {
  return new Map(list.map((d) => [d.code, d]));
}

// data/departments.json 은 pipeline 레포 data/departments.json 사본이다 (README 참고).
export function loadDepartments(file = join(process.cwd(), 'data', 'departments.json')): DepartmentIndex {
  return indexDepartments(JSON.parse(readFileSync(file, 'utf8')) as Department[]);
}
