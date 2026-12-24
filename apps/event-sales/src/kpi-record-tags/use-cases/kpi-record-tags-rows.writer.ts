import {
    BadGatewayException,
    ConflictException,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import type { KpiListRowLease } from '../../shared/kpi-list-flow/services/kpi-list-row-lock.service';
import { KPI_RECORD_TAGS_TEXT } from '../kpi-record-tags.const';
import { expectedTagsMatch, planRecordTags } from '../lib/kpi-record-tags-plan';
import {
    KpiRecordReader,
    type KpiRecordReadFailure,
    type KpiRecordRow,
} from '../services/kpi-record.reader';
import {
    KpiRecordWriter,
    type KpiRecordWriteResult,
} from '../services/kpi-record.writer';
import type { KpiRecordTagsTarget } from './kpi-record-tags-target.loader';

/** Итог записи строк: записанные и не прочитанные (в итог как незаписанные). */
export interface KpiRecordTagsWriteOutcome {
    readonly results: KpiRecordWriteResult[];
    readonly failures: KpiRecordReadFailure[];
}

/** Что сохраняют: отмеченные варианты и отметки при открытии формы. */
export interface KpiRecordTagsWriteInput {
    readonly tags: readonly string[];
    readonly expectedTags: readonly string[];
}

/**
 * Запись строк события ПОД замком: свежее чтение целиком (строку могли
 * дописать), 409 если признаки изменил кто-то другой, затем прямые update
 * по одной строке — KPI первой. Перед каждой записью — проверка, что замок
 * всё ещё наш: до записи KPI потерян — 409 «строку сейчас пишут» (ничего не
 * изменено); после — остальные строки не пишутся и идут в итог
 * незаписанными. Сбой чтения связанной строки — не «нет строки»: она тоже
 * идёт в итог незаписанной.
 *
 * NOTE: не `@Injectable` — создаётся `new` на один прогон рядом с
 * инстансом Битрикса из target.
 */
export class KpiRecordTagsRowsWriter {
    private readonly reader: KpiRecordReader;
    private readonly writer: KpiRecordWriter;

    constructor(
        private readonly target: KpiRecordTagsTarget,
        private readonly lease: KpiListRowLease,
    ) {
        this.reader = new KpiRecordReader(target.bitrix, target.portal);
        this.writer = new KpiRecordWriter(target.bitrix, target.portal);
    }

    async write(
        kpi: KpiRecordRow,
        input: KpiRecordTagsWriteInput,
    ): Promise<KpiRecordTagsWriteOutcome> {
        const freshKpi = await this.rereadKpi(kpi);
        this.assertNotChanged(freshKpi, input);
        const failures: KpiRecordReadFailure[] = [
            ...this.target.set.readFailures,
        ];
        const history = this.target.set.history
            ? await this.rereadOther(this.target.set.history, failures)
            : null;
        const uniq: KpiRecordRow[] = [];
        for (const row of this.target.set.uniq) {
            const fresh = await this.rereadOther(row, failures);
            if (fresh) uniq.push(fresh);
        }

        const [first, ...rest] = planRecordTags(
            { kpi: freshKpi, history, uniq },
            input.tags,
            this.target.catalog,
        );
        await this.assertHeld();
        const kpiResult = await this.writer.write(first.row, first.after);
        if (!kpiResult.written) {
            throw new BadGatewayException(KPI_RECORD_TAGS_TEXT.kpiNotWritten);
        }
        // KPI уже записана: потеря замка дальше — не 409, а остановка. Не
        // записанные строки идут в итог, и правка проходит хранилище, журнал
        // (с настоящим «до») и сделку — повтор допишет остальное.
        const results = [kpiResult];
        for (const [index, item] of rest.entries()) {
            if (!(await this.lease.isHeld())) {
                failures.push(
                    ...rest.slice(index).map(left => ({
                        list: left.row.listKind,
                        elementId: left.row.facts.elementId,
                        error: KPI_RECORD_TAGS_TEXT.lockLost,
                    })),
                );
                break;
            }
            results.push(await this.writer.write(item.row, item.after));
        }
        return { results, failures };
    }

    private async rereadKpi(kpi: KpiRecordRow): Promise<KpiRecordRow> {
        const read = await this.reader.reread(kpi);
        if (read.row) return read.row;
        if (read.error) {
            throw new ServiceUnavailableException(
                KPI_RECORD_TAGS_TEXT.readFailed,
            );
        }
        throw new NotFoundException(KPI_RECORD_TAGS_TEXT.notFound);
    }

    /**
     * Признаки изменил кто-то другой — 409. Повтор ТОГО ЖЕ сохранения
     * (после частичной записи) принимается: в записи KPI уже ровно
     * выбранные варианты.
     */
    private assertNotChanged(
        freshKpi: KpiRecordRow,
        input: KpiRecordTagsWriteInput,
    ): void {
        const current = freshKpi.facts.tags;
        const editable = this.target.editable;
        if (
            expectedTagsMatch(current, input.expectedTags, editable) ||
            expectedTagsMatch(current, input.tags, editable)
        ) {
            return;
        }
        throw new ConflictException(KPI_RECORD_TAGS_TEXT.conflict);
    }

    /** Связанная строка: есть — свежая; удалена — null; сбой — в итог. */
    private async rereadOther(
        row: KpiRecordRow,
        failures: KpiRecordReadFailure[],
    ): Promise<KpiRecordRow | null> {
        const read = await this.reader.reread(row);
        if (read.row) return read.row;
        if (read.error) {
            failures.push({
                list: row.listKind,
                elementId: row.facts.elementId,
                error: read.error,
            });
        }
        return null;
    }

    private async assertHeld(): Promise<void> {
        if (!(await this.lease.isHeld())) {
            throw new ConflictException(KPI_RECORD_TAGS_TEXT.lockLost);
        }
    }
}
