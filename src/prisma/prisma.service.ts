import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

// 연결은 첫 쿼리 때 맺는다 (DB가 죽어 있어도 앱은 뜨고 /health가 down을 보고하도록).
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
