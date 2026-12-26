import { createHash, randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Notice, Prisma, ScholarshipRecord } from '@prisma/client';
import { ApiException } from '../../common/api-exception.js';
import { isUuid } from '../../common/pagination.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PublishedNoticesCache } from '../../published/published-notices.cache.js';
import type {
  CreateNoticeDto,
  ListNoticesQueryDto,
  NoticeAttachmentDto,
  NoticeDetailDto,
  NoticeDto,
  NoticeListDto,
  NoticeSummaryDto,
  UpdateNoticeStatusDto,
} from './notices.dto.js';
import { extractPdfText, hasPdfMagic } from './pdf-text.js';

@Injectable()
export class NoticesService {
  private readonly logger = new Logger(NoticesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly published: PublishedNoticesCache,
  ) {}

  // ADN-1. PDF는 텍스트만 뽑아 attachments[].text에 넣고 원본은 저장하지 않는다.
  async create(dto: CreateNoticeDto, files: Express.Multer.File[]): Promise<NoticeDto> {
    const attachments: NoticeAttachmentDto[] = [];
    for (const file of files) attachments.push(await this.toAttachment(file));

    const now = new Date();
    const hash = createHash('sha256').update(dto.bodyText);
    for (const a of attachments) hash.update('\0').update(a.text ?? '');

    const notice = await this.prisma.notice.create({
      data: {
        source: 'manual',
        sourceId: randomUUID(),
        url: dto.url ?? null,
        title: dto.title.trim(),
        organization: dto.organization?.trim() ?? null,
        postedAt: now,
        noticeType: 'application',
        bodyText: dto.bodyText,
        attachments: attachments as unknown as Prisma.InputJsonArray,
        contentHash: hash.digest('hex'),
        status: 'collected',
        fetchedAt: now,
      },
    });
    this.published.invalidate();
    return toDto(notice);
  }

  // ADN-2
  async list(query: ListNoticesQueryDto): Promise<NoticeListDto> {
    const where: Prisma.NoticeWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.source ? { source: query.source } : {}),
      ...(query.q ? { title: { contains: query.q, mode: 'insensitive' } } : {}),
    };
    const [total, rows] = await this.prisma.$transaction([
      this.prisma.notice.count({ where }),
      this.prisma.notice.findMany({
        where,
        orderBy: [{ postedAt: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
    ]);
    return {
      items: rows.map(toSummary),
      total,
      page: query.page,
      limit: query.limit,
    };
  }

  // ADN-3
  async get(id: string): Promise<NoticeDetailDto> {
    if (!isUuid(id)) throw notFound();
    const row = await this.prisma.notice.findUnique({
      where: { id },
      include: { records: { orderBy: { version: 'desc' } } },
    });
    if (!row) throw notFound();
    return Object.assign(toDto(row), { records: row.records.map(toRecordDto) });
  }

  // ADN-4. published는 구조화 결과(current_record_id)가 있어야 한다.
  async updateStatus(id: string, dto: UpdateNoticeStatusDto): Promise<NoticeDto> {
    if (!isUuid(id)) throw notFound();
    const row = await this.prisma.notice.findUnique({ where: { id } });
    if (!row) throw notFound();
    if (dto.status === 'published' && !row.currentRecordId) {
      throw new ApiException(409, 'NO_RECORD', '구조화 결과가 없어 게시할 수 없습니다');
    }
    const updated = await this.prisma.notice.update({
      where: { id },
      data: { status: dto.status, statusReason: dto.reason ?? null },
    });
    this.published.invalidate();
    return toDto(updated);
  }

  private async toAttachment(file: Express.Multer.File): Promise<NoticeAttachmentDto> {
    const name =
      basename(file.originalname.replaceAll('\\', '/')).slice(0, 200) || 'attachment.pdf';
    if (!hasPdfMagic(file.buffer)) {
      throw new ApiException(400, 'FILE_REJECTED', `PDF 파일이 아닙니다: ${name}`);
    }
    let text: string;
    try {
      text = await extractPdfText(file.buffer);
    } catch (e) {
      this.logger.warn(
        `PDF 텍스트 추출 실패 (${name}): ${e instanceof Error ? e.message : String(e)}`,
      );
      throw new ApiException(400, 'FILE_REJECTED', `PDF를 읽을 수 없습니다: ${name}`);
    }
    return text === ''
      ? { name, kind: 'pdf', text: '', skipped_reason: 'no_text' } // 스캔본 등 텍스트 레이어 없음
      : { name, kind: 'pdf', text };
  }
}

function notFound(): NotFoundException {
  return new NotFoundException('공고를 찾을 수 없습니다');
}

function toSummary(n: Notice): NoticeSummaryDto {
  return {
    id: n.id,
    source: n.source,
    sourceId: n.sourceId,
    url: n.url,
    title: n.title,
    organization: n.organization,
    postedAt: n.postedAt?.toISOString() ?? null,
    noticeType: n.noticeType,
    status: n.status,
    statusReason: n.statusReason,
    needsReview: n.needsReview,
    currentRecordId: n.currentRecordId,
    updatedAt: n.updatedAt.toISOString(),
  };
}

function toDto(n: Notice): NoticeDto {
  return Object.assign(toSummary(n), {
    bodyText: n.bodyText,
    attachments: n.attachments as unknown as NoticeAttachmentDto[],
    firstSeenAt: n.firstSeenAt.toISOString(),
    fetchedAt: n.fetchedAt.toISOString(),
  });
}

function toRecordDto(r: ScholarshipRecord) {
  return {
    id: r.id,
    version: r.version,
    record: r.record as Record<string, unknown>,
    structuredBy: r.structuredBy,
    model: r.model,
    createdBy: r.createdBy,
    createdAt: r.createdAt.toISOString(),
  };
}
