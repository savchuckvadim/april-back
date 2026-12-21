import { Injectable, NotFoundException } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PBXService } from '@/modules/pbx';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { EventTagDefinition } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { EventReportSettingsResolver } from '../../event-report/services/settings/event-report-settings.resolver';
import {
    KPI_RECORD_TAGS_BLOCK,
    KPI_RECORD_TAGS_DENIAL,
    KPI_RECORD_TAGS_TEXT,
    type KpiRecordTagsBlockKind,
    type KpiRecordTagsDenial,
} from '../kpi-record-tags.const';
import type { KpiRecordTagsTargetDto } from '../dto/kpi-record-tags-request.dto';
import {
    editableTagsOf,
    isDoneRecord,
    isSaleFinalRecord,
    isUniqCopyRecord,
    saleSourcesOfTags,
} from '../lib/kpi-record-tags-merge';
import { recordCreatedAt } from '../lib/kpi-record-dates';
import { KpiRecordAppUserZoneService } from '../services/kpi-record-app-user-zone.service';
import {
    KpiRecordTagsAccessService,
    type KpiRecordTagsAccessDecision,
} from '../services/kpi-record-tags-access.service';
import {
    KpiRecordReader,
    type KpiRecordRow,
    type KpiRecordSet,
} from '../services/kpi-record.reader';
import { KpiRecordWriter } from '../services/kpi-record.writer';

/** Почему правка закрыта: вид (для ответа ручки) и текст для человека. */
export interface KpiRecordTagsBlock {
    readonly kind: KpiRecordTagsBlockKind;
    readonly text: string;
}

/** Запись, права и что можно отметить — общее для вариантов и сохранения. */
export interface KpiRecordTagsTarget {
    /** Инстанс домена запроса — только для этого прогона (не в this). */
    readonly bitrix: BitrixService;
    readonly portal: PortalModel;
    readonly set: KpiRecordSet;
    /** Запись KPI события; null — не найдена (правка закрыта). */
    readonly kpi: KpiRecordRow | null;
    readonly access: KpiRecordTagsAccessDecision;
    readonly catalog: readonly EventTagDefinition[];
    /** Варианты правки для типа записи. */
    readonly editable: readonly EventTagDefinition[];
    readonly isSaleFinal: boolean;
    /**
     * Снять последний источник нельзя: настройка включена, запись — финал
     * «Продажа» и у неё сейчас есть источник.
     */
    readonly saleSourceRequired: boolean;
    /** Почему правка закрыта; null — открыта. */
    readonly blocked: KpiRecordTagsBlock | null;
}

const DENIAL_TEXT: Record<KpiRecordTagsDenial, string> = {
    [KPI_RECORD_TAGS_DENIAL.selfExpired]: KPI_RECORD_TAGS_TEXT.selfExpired,
    [KPI_RECORD_TAGS_DENIAL.foreign]: KPI_RECORD_TAGS_TEXT.foreign,
    [KPI_RECORD_TAGS_DENIAL.unavailable]: KPI_RECORD_TAGS_TEXT.unavailable,
};

/**
 * Загрузка записи для «Изменить признаки»: строка, её пара KPI/история и
 * копии уникальных (прямые чтения на инстансе домена), права правящего,
 * каталог признаков и применимость. Без bitrix-состояния в this.
 */
@Injectable()
export class KpiRecordTagsTargetLoader {
    constructor(
        private readonly pbx: PBXService,
        private readonly access: KpiRecordTagsAccessService,
        private readonly settings: EventReportSettingsResolver,
        private readonly appUserZone: KpiRecordAppUserZoneService,
    ) {}

    async load(dto: KpiRecordTagsTargetDto): Promise<KpiRecordTagsTarget> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(dto.domain);
        const set = await new KpiRecordReader(bitrix, portal).resolve(
            dto.list,
            dto.elementId,
        );
        if (!set) throw new NotFoundException(KPI_RECORD_TAGS_TEXT.notFound);

        const kpi = set.kpi;
        const facts = (kpi ?? set.target).facts;
        const access = await this.access.check({
            domain: dto.domain,
            requesterId: Number(dto.requesterUserId),
            responsibleId: facts.responsibleId,
            // DATE_CREATE — в поясе пользователя приложения (если задан),
            // а не процесса и не обязательно портала.
            createdAt: recordCreatedAt(
                facts.createdAt,
                portal.getTimezone(),
                await this.appUserZone.zoneOf(dto.domain, bitrix.user),
            ),
        });
        const catalog = await this.settings.eventTags(dto.domain);
        const isSaleFinal = isSaleFinalRecord(facts);
        // Обязательный источник: снять ПОСЛЕДНИЙ нельзя. Продажа без
        // источника (старые, постпродажа, ТМЦ) сохраняется и без него.
        const saleSourceRequired =
            isSaleFinal &&
            saleSourcesOfTags(facts.tags, catalog).length > 0 &&
            (await this.settings.requireSaleSource(dto.domain));
        return {
            bitrix,
            portal,
            set,
            kpi,
            access,
            catalog,
            editable: kpi ? editableTagsOf(kpi.facts, catalog) : [],
            isSaleFinal,
            saleSourceRequired,
            blocked: this.blockedReason(set, kpi, access, bitrix, portal),
        };
    }

    private blockedReason(
        set: KpiRecordSet,
        kpi: KpiRecordRow | null,
        access: KpiRecordTagsAccessDecision,
        bitrix: BitrixService,
        portal: PortalModel,
    ): KpiRecordTagsBlock | null {
        const block = (
            kind: KpiRecordTagsBlockKind,
            text: string,
        ): KpiRecordTagsBlock => ({ kind, text });
        if (isUniqCopyRecord(set.target.facts)) {
            return block(
                KPI_RECORD_TAGS_BLOCK.record,
                KPI_RECORD_TAGS_TEXT.uniqCopy,
            );
        }
        if (!kpi) {
            return block(
                KPI_RECORD_TAGS_BLOCK.missing,
                KPI_RECORD_TAGS_TEXT.noKpiPair,
            );
        }
        if (!isDoneRecord(kpi.facts)) {
            return block(
                KPI_RECORD_TAGS_BLOCK.record,
                KPI_RECORD_TAGS_TEXT.notDone,
            );
        }
        if (!new KpiRecordWriter(bitrix, portal).hasTagsField(kpi)) {
            return block(
                KPI_RECORD_TAGS_BLOCK.config,
                KPI_RECORD_TAGS_TEXT.noTagsField,
            );
        }
        return access.allowed
            ? null
            : block(KPI_RECORD_TAGS_BLOCK.access, DENIAL_TEXT[access.reason]);
    }
}
