import { HealthService } from './health.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

function serviceWith(queryRaw: () => Promise<unknown>) {
  const prisma = { $queryRaw: vi.fn(queryRaw) } as unknown as PrismaService;
  return new HealthService(prisma);
}

describe('HealthService', () => {
  it('DB 응답이 오면 up', async () => {
    const service = serviceWith(() => Promise.resolve([{ '?column?': 1 }]));
    await expect(service.check()).resolves.toEqual({ status: 'ok', db: 'up' });
  });

  it('DB 쿼리가 실패하면 down', async () => {
    const service = serviceWith(() =>
      Promise.reject(new Error('connection refused')),
    );
    await expect(service.check()).resolves.toEqual({
      status: 'error',
      db: 'down',
    });
  });
});
