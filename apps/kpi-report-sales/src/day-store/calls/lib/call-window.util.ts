/**
 * Окна выборки телефонии в МЕСТНОМ времени портала. Фильтр
 * voximplant.statistic.get строгий (`>` и `<` — как у старых ручек и
 * догона звонков), поэтому начало сдвинуто на секунду назад: звонок ровно
 * в начале окна не теряется. Значения — ISO в UTC (`…Z`): без «+» в
 * строке, который в запросе превращается в пробел. Чистые функции.
 */
import { shiftIsoDay } from '@lib/kpi-day-store';
import type { VoximplantWindowFilter } from '../../../airtime/types/airtime-statistic.type';
import { portalHourStart } from '../../lib/day-store-clock.util';

/** Секунда до начала окна: строгий `>` берёт и звонок ровно в начале. */
const BEFORE_START_MS = 1_000;

const sinceOf = (start: Date): string =>
    new Date(start.getTime() - BEFORE_START_MS).toISOString();

/** Местный день портала целиком: с полуночи до полуночи следующего дня. */
export function callDayFilter(
    domain: string,
    day: string,
): VoximplantWindowFilter {
    return {
        '>CALL_START_DATE': sinceOf(portalHourStart(domain, day, 0)),
        '<CALL_START_DATE': portalHourStart(
            domain,
            shiftIsoDay(day, 1),
            0,
        ).toISOString(),
    };
}

/** С начала местного часа и до сейчас (верхней границы нет). */
export function callFromHourFilter(
    domain: string,
    day: string,
    hour: number,
): VoximplantWindowFilter {
    return { '>CALL_START_DATE': sinceOf(portalHourStart(domain, day, hour)) };
}
