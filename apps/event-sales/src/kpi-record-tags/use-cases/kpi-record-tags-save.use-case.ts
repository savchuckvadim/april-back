import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    HttpException,
    Injectable,
    NotFoundException,
    UnprocessableEntityException,
} from '@nestjs/common';
import { KpiListRowLock } from '../../shared/kpi-list-flow/services/kpi-list-row-lock.service';
import {
    KPI_RECORD_TAGS_BLOCK,
    KPI_RECORD_TAGS_TEXT,
    type KpiRecordTagsBlockKind,
} from '../kpi-record-tags.const';
import type { KpiRecordTagsSaveDto } from '../dto/kpi-record-tags-request.dto';
import type { KpiRecordTagsSaveResponseDto } from '../dto/kpi-record-tags-response.dto';
import { saleSourceMissing } from '../lib/kpi-record-tags-merge';
import type { KpiRecordRow } from '../services/kpi-record.reader';
import {
    KpiRecordTagsRowsWriter,
    type KpiRecordTagsWriteOutcome,
} from './kpi-record-tags-rows.writer';
import {
    KpiRecordTagsTargetLoader,
    type KpiRecordTagsTarget,
} from './kpi-record-tags-target.loader';
import { KpiRecordTagsAftermath } from './kpi-record-tags.aftermath';

/** Ответ на закрытую правку: вид → HTTP-исключение. */
const BLOCK_EXCEPTION: Record<
    KpiRecordTagsBlockKind,
    (text: string) => HttpException
> = {
    [KPI_RECORD_TAGS_BLOCK.access]: text => new ForbiddenException(text),
    [KPI_RECORD_TAGS_BLOCK.record]: text => new BadRequestException(text),
    [KPI_RECORD_TAGS_BLOCK.missing]: text => new NotFoundException(text),
    [KPI_RECORD_TAGS_BLOCK.config]: text =>
        new UnprocessableEntityException(text),
};

/**
 * Сохранение признаков записи («Изменить признаки», вариант А+): правка
 * строки «ОП KPI», её пары в «ОП История» и копий уникальных презентаций.
 *
 * Порядок: права и вид записи → замок строк (общий с дописью ссылок
 * смартов, продлевается, пока держим) → запись под замком
 * (KpiRecordTagsRowsWriter: свежее чтение, 409, прямые update, KPI
 * первой, проверка замка перед каждой записью) → хранилище, поле сделки и
 * кэш финансов, журнал (KpiRecordTagsAftermath).
 */
@Injectable()
export class KpiRecordTagsSaveUseCase {
    constructor(
        private readonly loader: KpiRecordTagsTargetLoader,
        private readonly rowLock: KpiListRowLock,
        private readonly aftermath: KpiRecordTagsAftermath,
    ) {}

    async save(
        dto: KpiRecordTagsSaveDto,
    ): Promise<KpiRecordTagsSaveResponseDto> {
        const target = await this.loader.load(dto);
        const kpi = this.assertEditable(target);
        this.assertSaleSource(dto, target);

        const rows = [kpi, target.set.history, ...target.set.uniq].filter(
            (row): row is KpiRecordRow => row !== null,
        );
        const lease = await this.rowLock.acquire(
            dto.domain,
            rows.map(row => ({
                iblockId: row.list.bitrixId,
                elementId: row.facts.elementId,
            })),
        );
        if (!lease) throw new ConflictException(KPI_RECORD_TAGS_TEXT.busy);
        let outcome: KpiRecordTagsWriteOutcome;
        try {
            outcome = await new KpiRecordTagsRowsWriter(target, lease).write(
                kpi,
                dto,
            );
        } finally {
            await lease.release();
        }
        return this.aftermath.complete(dto, target, outcome);
    }

    /** Правка открыта — запись KPI; иначе ответ по виду запрета. */
    private assertEditable(target: KpiRecordTagsTarget): KpiRecordRow {
        if (target.blocked) {
            throw BLOCK_EXCEPTION[target.blocked.kind](target.blocked.text);
        }
        if (!target.kpi) {
            throw new NotFoundException(KPI_RECORD_TAGS_TEXT.noKpiPair);
        }
        return target.kpi;
    }

    /**
     * Источники: можно несколько; по настройке нельзя снять последний у
     * продажи, где источник есть (продажа без источника — без требования).
     */
    private assertSaleSource(
        dto: KpiRecordTagsSaveDto,
        target: KpiRecordTagsTarget,
    ): void {
        if (
            saleSourceMissing(
                dto.tags,
                target.editable,
                target.saleSourceRequired,
            )
        ) {
            throw new BadRequestException(KPI_RECORD_TAGS_TEXT.sourceRequired);
        }
    }
}
