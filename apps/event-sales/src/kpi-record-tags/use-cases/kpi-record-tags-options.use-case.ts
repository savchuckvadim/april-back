import { Injectable } from '@nestjs/common';
import {
    AUTO_EVENT_TAGS,
    isAutoEventTagCode,
} from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import type { KpiRecordTagsTargetDto } from '../dto/kpi-record-tags-request.dto';
import type {
    KpiRecordTagDto,
    KpiRecordTagsOptionsResponseDto,
} from '../dto/kpi-record-tags-response.dto';
import { optionGroupOf } from '../lib/kpi-record-tags-merge';
import { KpiRecordTagsTargetLoader } from './kpi-record-tags-target.loader';

/**
 * Варианты правки признаков записи: что можно отметить (по типу события и
 * — у «Продажи» — источники), что отмечено, автопризнаки и прочие коды,
 * право и срок. Ничего не пишет.
 */
@Injectable()
export class KpiRecordTagsOptionsUseCase {
    constructor(private readonly loader: KpiRecordTagsTargetLoader) {}

    async options(
        dto: KpiRecordTagsTargetDto,
    ): Promise<KpiRecordTagsOptionsResponseDto> {
        const target = await this.loader.load(dto);
        const current = target.kpi?.facts.tags ?? [];
        const marked = new Set(current);
        const editableCodes = new Set(target.editable.map(tag => tag.code));
        const access = target.access;
        return {
            editable: target.blocked === null,
            reason: target.blocked?.text ?? null,
            role: access.allowed ? access.role : null,
            editableUntil: access.editableUntil?.toISOString() ?? null,
            kpiElementId: target.kpi?.facts.elementId ?? null,
            historyElementId: target.set.history?.facts.elementId ?? null,
            isSaleFinal: target.isSaleFinal,
            saleSourceRequired: target.saleSourceRequired,
            options: target.editable.map(tag => ({
                code: tag.code,
                title: tag.title,
                checked: marked.has(tag.code),
                group: target.kpi ? optionGroupOf(target.kpi.facts, tag) : null,
            })),
            autoTags: AUTO_EVENT_TAGS.filter(tag => marked.has(tag.code)).map(
                (tag): KpiRecordTagDto => ({
                    code: tag.code,
                    title: tag.title,
                }),
            ),
            keptTags: current.filter(
                code => !isAutoEventTagCode(code) && !editableCodes.has(code),
            ),
        };
    }
}
