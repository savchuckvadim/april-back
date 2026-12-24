import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '@/core/prisma';
import { PBXService } from '@lib/pbx/pbx.service';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { IPCategory } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { DealStageDto, DealStagesResponseDto } from '../dto/deal-stage.dto';

/**
 * Строка ответа `crm.dealcategory.stage.list`. Поля — примитивы, а не
 * `unknown`: их приходится приводить к строке, а `String(unknown)` на
 * объекте молча дал бы «[object Object]» в значении настройки.
 */
interface BitrixStageRow {
    STATUS_ID: string | null;
    NAME: string | null;
    SEMANTICS: string | null;
}

/** Ответ REST Битрикса с массивом в `result`. */
interface BitrixListResponse {
    result?: unknown;
}

/**
 * Живые стадии воронки сделок портала — источник для выбора стадии в
 * админке (`pick: 'bitrix-deal-stages'`).
 *
 * Зачем ручка нужна: стадию у нас адресуют КОДОМ из канона portal-lib, но
 * владельцы порталов заводят свои стадии руками, и Битрикс генерирует им
 * коды вида `UC_YJOC8K`. В канон такие не попадают (он общий для всех
 * порталов), поэтому единственный способ указать такую стадию — настройка
 * портала с готовым `C97:UC_YJOC8K`. Чтобы владелец не переписывал этот код
 * из адресной строки руками, список стадий отдаётся сюда.
 *
 * Живёт в админском приложении, а не в сторе настроек, по той же причине,
 * что и источник полей анкет: здесь есть `PBXService`, а стор настроек
 * импортируют прикладные приложения — Битрикс им в DI не нужен
 * (ai/rules/app-api-surface.md).
 */
@Injectable()
export class DealStagesService {
    private readonly logger = new Logger(DealStagesService.name);

    constructor(
        private readonly prisma: PrismaService,
        private readonly pbxService: PBXService,
    ) {}

    /**
     * Стадии воронки портала: из Битрикса — живой состав и названия, из
     * нашего слепка — код стадии (null, если стадии в каноне нет).
     */
    async list(
        portalId: number,
        categoryCode: PbxDealCategoryCodeEnum,
    ): Promise<DealStagesResponseDto> {
        const domain = await this.requireDomain(portalId);
        const { bitrix, PortalModel: portal } =
            await this.pbxService.init(domain);
        const category = portal.getDealCategoryByCode(categoryCode);
        if (!category) {
            throw new NotFoundException(
                `Воронка «${categoryCode}» не найдена в слепке портала ${domain}`,
            );
        }
        const live = await this.readLiveStages(bitrix, category.bitrixId);
        return {
            domain,
            categoryBitrixId: String(category.bitrixId),
            categoryName: category.name,
            stages: live.map(row => this.toDto(row, category)),
        };
    }

    /**
     * Живые стадии воронки. Ошибку Битрикса не глотаем: пустой список в
     * админке выглядел бы как «у воронки нет стадий», и владелец вписал бы
     * код стадии руками — ровно то, от чего ручка избавляет.
     */
    private async readLiveStages(
        bitrix: Awaited<ReturnType<PBXService['init']>>['bitrix'],
        categoryBitrixId: string | number,
    ): Promise<BitrixStageRow[]> {
        const response = (await bitrix.api.call('crm.dealcategory.stage.list', {
            id: categoryBitrixId,
        })) as BitrixListResponse;
        const rows = response.result;
        if (!Array.isArray(rows)) {
            this.logger.warn(
                `[deal-stages] воронка ${String(categoryBitrixId)}: Битрикс вернул не массив стадий`,
            );
            return [];
        }
        return rows.map(row => this.toRow(row));
    }

    /**
     * Сырая строка Битрикса → наша, с примитивами в полях. Значения, не
     * похожие на строку или число (объект, массив), отбрасываем: иначе
     * `String()` положил бы в настройку портала «[object Object]».
     */
    private toRow(raw: unknown): BitrixStageRow {
        const row = (raw ?? {}) as Record<string, unknown>;
        const primitive = (value: unknown): string | null =>
            typeof value === 'string' || typeof value === 'number'
                ? String(value)
                : null;
        return {
            STATUS_ID: primitive(row.STATUS_ID),
            NAME: primitive(row.NAME),
            SEMANTICS: primitive(row.SEMANTICS),
        };
    }

    /**
     * Стадия Битрикса → строка списка. Код ищем по полному идентификатору
     * (`C97:UC_…`), который собирается так же, как его собирает запись в
     * сделку: у общей воронки (0) префикса нет.
     */
    private toDto(row: BitrixStageRow, category: IPCategory): DealStageDto {
        const id = row.STATUS_ID ?? '';
        const ours = category.stages.find(
            stage => this.stageId(category, String(stage.bitrixId)) === id,
        );
        return {
            id,
            name: row.NAME ?? '',
            code: ours?.code ?? null,
            semantics: row.SEMANTICS ? row.SEMANTICS : null,
        };
    }

    /** `STATUS_ID` стадии: у общей воронки (0) он без префикса `C0:`. */
    private stageId(category: IPCategory, stageBitrixId: string): string {
        return String(category.bitrixId) === '0'
            ? stageBitrixId
            : `C${String(category.bitrixId)}:${stageBitrixId}`;
    }

    /** Домен портала по его идентификатору в нашей БД. */
    private async requireDomain(portalId: number): Promise<string> {
        const portal = await this.prisma.portal.findUnique({
            where: { id: BigInt(portalId) },
            select: { domain: true },
        });
        if (!portal?.domain) {
            throw new NotFoundException(`Портал ${portalId} не найден`);
        }
        return portal.domain;
    }
}
