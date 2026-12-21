import {
    BadGatewayException,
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
import {
    CHOSEN_SALE_SOURCE_ISSUE,
    chosenSaleSourceIssue,
} from '../lib/kpi-record-tags-merge';
import { expectedTagsMatch, planRecordTags } from '../lib/kpi-record-tags-plan';
import {
    KpiRecordReader,
    type KpiRecordRow,
} from '../services/kpi-record.reader';
import {
    KpiRecordWriter,
    type KpiRecordWriteResult,
} from '../services/kpi-record.writer';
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
 * смартов) → свежее чтение строк целиком → 409, если признаки уже
 * изменили → запись прямыми update по одной строке, KPI первой (по ней
 * считается отчёт; не записалась — дальше не идём) → хранилище, поле
 * сделки и кэш финансов, журнал (KpiRecordTagsAftermath).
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
        let results: KpiRecordWriteResult[];
        try {
            results = await this.writeFresh(dto, target, kpi);
        } finally {
            await lease.release();
        }
        return this.aftermath.complete(dto, target, results);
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

    /** Источник — то же условие, что при отчёте: один, обязателен по настройке. */
    private assertSaleSource(
        dto: KpiRecordTagsSaveDto,
        target: KpiRecordTagsTarget,
    ): void {
        const issue = chosenSaleSourceIssue(
            dto.tags,
            target.editable,
            target.saleSourceRequired,
        );
        if (issue === CHOSEN_SALE_SOURCE_ISSUE.multiple) {
            throw new BadRequestException(KPI_RECORD_TAGS_TEXT.oneSource);
        }
        if (issue === CHOSEN_SALE_SOURCE_ISSUE.missing) {
            throw new BadRequestException(KPI_RECORD_TAGS_TEXT.sourceRequired);
        }
    }

    /**
     * Под замком: строки перечитываются целиком (их могли дописать после
     * первого чтения), проверяется 409, затем запись — KPI первой.
     */
    private async writeFresh(
        dto: KpiRecordTagsSaveDto,
        target: KpiRecordTagsTarget,
        kpi: KpiRecordRow,
    ): Promise<KpiRecordWriteResult[]> {
        const reader = new KpiRecordReader(target.bitrix, target.portal);
        const freshKpi = await reader.reread(kpi);
        if (!freshKpi)
            throw new NotFoundException(KPI_RECORD_TAGS_TEXT.notFound);
        if (
            !expectedTagsMatch(
                freshKpi.facts.tags,
                dto.expectedTags,
                target.editable,
            )
        ) {
            throw new ConflictException(KPI_RECORD_TAGS_TEXT.conflict);
        }
        const history = target.set.history
            ? await reader.reread(target.set.history)
            : null;
        const uniq: KpiRecordRow[] = [];
        for (const row of target.set.uniq) {
            const fresh = await reader.reread(row);
            if (fresh) uniq.push(fresh);
        }

        const plan = planRecordTags(
            { kpi: freshKpi, history, uniq },
            dto.tags,
            target.catalog,
        );
        const writer = new KpiRecordWriter(target.bitrix, target.portal);
        const [first, ...rest] = plan;
        const kpiResult = await writer.write(first.row, first.after);
        if (!kpiResult.written) {
            throw new BadGatewayException(KPI_RECORD_TAGS_TEXT.kpiNotWritten);
        }
        const results = [kpiResult];
        for (const item of rest) {
            results.push(await writer.write(item.row, item.after));
        }
        return results;
    }
}
