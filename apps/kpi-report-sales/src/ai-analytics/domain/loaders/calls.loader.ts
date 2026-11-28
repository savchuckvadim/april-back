import { Injectable } from '@nestjs/common';
import { CallReportAnalyticsDataService } from '@lib/call-lib';
import {
    hasEarlyCallDate,
    type DatedEarlyRecord,
} from '@lib/sales-ai-analytics';
import { DatedLiteRow, hasCallDate } from './lite-row.mapper';

/**
 * Звонки периода и ранние записи разговоров из нескольких записей (связь
 * оборвалась, менеджер перезвонил). Ранняя запись — не звонок: в `rows` её
 * нет, разбор всего разговора лежит у главной записи.
 */
export interface LiteCallsWithEarly {
    rows: DatedLiteRow[];
    earlyRecords: DatedEarlyRecord[];
}

/**
 * Загрузчик звонков: lite-выборка call-lib (транскрипции без текста +
 * нужные поля разбора) за UTC-окно. Кэш call-lib не используется —
 * кэширует уже готовый результат сам модуль (пульс/повестка/настройки).
 * Периметр requester'а применяется ПОСЛЕ (результат общий на домен).
 */
@Injectable()
export class CallsLoader {
    constructor(private readonly data: CallReportAnalyticsDataService) {}

    async loadLite(
        domain: string,
        from: Date,
        to: Date,
    ): Promise<DatedLiteRow[]> {
        return (await this.loadLiteWithEarly(domain, from, to)).rows;
    }

    /**
     * Звонки и ранние записи разговоров одной выборкой (одно чтение базы):
     * ранние записи нужны только списку разборов, остальным читателям
     * достаточно `loadLite`. Набор без поля ранних записей — как без них.
     */
    async loadLiteWithEarly(
        domain: string,
        from: Date,
        to: Date,
    ): Promise<LiteCallsWithEarly> {
        const dataset = await this.data.loadLite({
            domain,
            from: from.toISOString(),
            to: to.toISOString(),
            useCache: false,
            saveToHistory: false,
        });
        return {
            rows: dataset.rows.filter(hasCallDate),
            earlyRecords: (dataset.earlyRecords ?? []).filter(hasEarlyCallDate),
        };
    }
}
