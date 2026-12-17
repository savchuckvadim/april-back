import type { Logger } from '@nestjs/common';
import { DAY_STORE_REPORT_LABEL } from '../../day-store/constants/day-store.const';
import { portalToday } from '../../day-store/lib/day-store-clock.util';
import { DAY_STORE_REPORT_KIND } from '../../day-store/report-source/day-store-readiness.gate';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import { KPI_DIGEST_SOURCES } from '../constants/digest.const';
import { callsPartitionFromStore } from '../lib/digest-calls-store.util';
import type { DigestDayStorePort } from '../types/digest-day-store.type';
import type { DigestCallsPartition } from '../types/digest-partition.type';
import type { DigestSourced } from '../types/digest-timings.type';

/**
 * Звонки дня дайджеста: из хранилища показателей по дням, когда режим
 * портала `on` и хранилищу можно верить, иначе — из Битрикса, как раньше.
 * Верить ли — решает не дайджест, а тот же путь, что у телефонии отчёта
 * (`DayStoreReportSource.callHoursOfDay`: готовность закрытых дней, свежая
 * удачная дочитка для сегодня, замок портала, «идёт перечитка»; причина
 * «считаем из Битрикса» — в его журнале). «Обновить» (forceRefresh) в
 * режиме `on` — свежие числа из Битрикса сразу; закрытый день телефонии
 * перечитывается джобой очереди хранилища (как «Пересчитать» отчёта), а
 * сегодняшний — нет: его держит дочитка, а перечитка на каждое нажатие
 * занимала бы замок портала и уводила отчёт за сегодня в Битрикс. Сбой пути
 * хранилища — warn и Битрикс: звонки не должны пропадать из-за базы.
 * НЕ Injectable: строится на генерацию.
 */
export class DigestCallsSource {
    constructor(
        private readonly domain: string,
        private readonly store: DigestDayStorePort | undefined,
        private readonly fromBitrix: (
            date: IsoDate,
        ) => Promise<DigestCallsPartition>,
        private readonly logger: Logger,
    ) {}

    async build(
        date: IsoDate,
        { now, force }: { now: Date; force: boolean },
    ): Promise<DigestSourced<DigestCallsPartition>> {
        const stored = await this.fromStore(date, now, force);
        if (stored) return { value: stored, source: KPI_DIGEST_SOURCES.store };
        return {
            value: await this.fromBitrix(date),
            source: KPI_DIGEST_SOURCES.bitrix,
        };
    }

    /** Партиция из часов хранилища или null (считаем из Битрикса). */
    private async fromStore(
        date: IsoDate,
        now: Date,
        force: boolean,
    ): Promise<DigestCallsPartition | null> {
        const { store, domain } = this;
        if (!store) return null;
        try {
            if (!(await store.isOn(domain))) return null;
            if (force) {
                if (date !== portalToday(domain, now)) {
                    await store.requestReread(
                        { domain, from: date, to: date, now },
                        DAY_STORE_REPORT_KIND.calls,
                    );
                }
                return null;
            }
            const hours = await store.callHoursOfDay({
                domain,
                day: date,
                now,
                label: DAY_STORE_REPORT_LABEL.digest,
            });
            return hours
                ? callsPartitionFromStore(date, hours, new Date().toISOString())
                : null;
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `[${domain}] звонки за ${date}: хранилище не прочитано — из Битрикса: ${message}`,
            );
            return null;
        }
    }
}
