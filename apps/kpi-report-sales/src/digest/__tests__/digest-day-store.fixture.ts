/**
 * Телефония одного дня для сверки «дайджест из хранилища == дайджест из
 * Битрикса»: все звонки дня портала (как их читает хранилище — без
 * фильтра длительности), то, что отдаёт Битрикс старому пути дайджеста
 * (`>CALL_DURATION: 0`), и часы хранилища — настоящей свёрткой загрузки
 * (`rollupCallRows`). Портал — в поясе Москвы, время звонков — +03:00.
 */
import type { KpiCallHourInput } from '@lib/kpi-day-store';
import type { VoximplantAirtimeRow } from '../../airtime/types/airtime-statistic.type';
import { rollupCallRows } from '../../day-store/calls/lib/call-hour-rollup.util';
import { DIGEST_DAY } from './digest-use-case.fixture';

export const DIGEST_STORE_DOMAIN = 'example.bitrix24.ru';

const call = (
    id: number,
    userId: string,
    seconds: string,
    type: string,
    time: string,
): VoximplantAirtimeRow => ({
    ID: id,
    CALL_ID: `c${id}`,
    PORTAL_USER_ID: userId,
    CALL_DURATION: seconds,
    CALL_TYPE: type,
    CALL_START_DATE: `${DIGEST_DAY}T${time}+03:00`,
});

/** Все звонки дня портала (CALL_TYPE 1, 4 — исходящие; 2, 3 — входящие). */
export const DAY_CALLS: VoximplantAirtimeRow[] = [
    call(1, '42', '90', '1', '09:05:00'),
    call(2, '42', '200', '2', '09:40:00'),
    // Набор без разговора — не в эфире.
    call(3, '42', '0', '1', '10:00:00'),
    // Прочий тип — только в общих звонках и секундах.
    call(4, '42', '45', '5', '10:30:00'),
    // Ровно 30 с — не «> 30 с».
    call(10, '42', '30', '1', '00:15:00'),
    call(5, '7', '700', '3', '15:30:00'),
    call(6, '7', '31', '4', '15:59:59'),
    call(7, '7', '601', '1', '23:59:59'),
    // Сотрудник только с наборами — в звонках дайджеста его нет.
    call(8, '8', '0', '1', '12:00:00'),
    // Без сотрудника — не считается нигде.
    call(9, '', '60', '1', '12:30:00'),
];

/** Что отдаёт Битрикс старому пути дайджеста: только длиннее 0 с. */
export const BITRIX_DAY_CALLS: VoximplantAirtimeRow[] = DAY_CALLS.filter(
    row => Number(row.CALL_DURATION) > 0,
);

/** Часы хранилища за день — свёртка загрузки хранилища. */
export const STORE_DAY_HOURS: KpiCallHourInput[] = rollupCallRows(
    DAY_CALLS,
    DIGEST_STORE_DOMAIN,
).rows;
