import { BitrixDateTime, ETimeZone } from '@lib/shared/lib/date';
import {
    addWorkingMinutes,
    PortalWorkingHours,
} from '@lib/portal-working-hours';
import { parseBpUserId } from './approved-presentation-flow-dto.builder';
import {
    joinRpaMultiText,
    parseRpaCrmBinding,
    RpaFieldResolver,
    RpaItemRow,
} from './rpa-approved-request.mapper';
import {
    RPA_PRESENTATION_FIELD,
    RpaPresentationFieldCode,
} from './rpa-presentation-fields.const';

/** Стадия РПА, в которой заявка ждёт менеджера ОП, а не руководителя. */
export const RPA_PRESENTATION_MANAGER_STAGE_CODE = 'rpa_pres_manager';

/** За сколько часов до презентации напоминаем о несогласованной заявке. */
export const TMC_REMIND_HOURS_BEFORE = 3;

/** Заявка ТМЦ из РПА: только то, что нужно присмотру. */
export interface TmcRequestRow {
    rpaItemId: number;
    /** Когда заявка попала в текущую стадию. */
    movedAt: Date | null;
    movedBy: number;
    tmcDealId: number;
    companyId: number;
    /** Сотрудник ТМЦ, подавший заявку. */
    tmcId: number;
    ownerId: number;
    managerId: number;
    deadline: BitrixDateTime | null;
    /** Что написали руководитель и менеджер. */
    decisionComment: string;
}

/** Почему пора напомнить. */
export const TMC_REMINDER_KIND = {
    /** Рабочий день в одной стадии. */
    waiting: 'waiting',
    /** Презентация вот-вот, а заявка не согласована. */
    soon: 'soon',
} as const;

export type TmcReminderKind =
    (typeof TMC_REMINDER_KIND)[keyof typeof TMC_REMINDER_KIND];

const HOUR_MS = 60 * 60 * 1000;

export function mapTmcRequestRow(
    item: RpaItemRow,
    resolveField: RpaFieldResolver,
    timezone: ETimeZone,
): TmcRequestRow {
    const value = (code: RpaPresentationFieldCode): unknown => {
        const key = resolveField(code);
        return key ? item[key] : undefined;
    };
    const user = (code: RpaPresentationFieldCode): number => {
        const raw = value(code);
        const first: unknown = Array.isArray(raw) ? raw[0] : raw;
        return typeof first === 'string' || typeof first === 'number'
            ? parseBpUserId(first)
            : 0;
    };
    return {
        rpaItemId: Number(item.id) || 0,
        movedAt:
            BitrixDateTime.fromBitrixField(item.movedTime, timezone)
                ?.toDayjs()
                .toDate() ?? null,
        movedBy: Number(item.movedBy) || 0,
        tmcDealId: parseRpaCrmBinding(value(RPA_PRESENTATION_FIELD.tmcDeal)),
        companyId: parseRpaCrmBinding(value(RPA_PRESENTATION_FIELD.company)),
        tmcId: user(RPA_PRESENTATION_FIELD.lastPresPlanResponsible),
        ownerId: user(RPA_PRESENTATION_FIELD.ownerOp),
        managerId: user(RPA_PRESENTATION_FIELD.lastPresDoneResponsible),
        deadline: BitrixDateTime.fromBitrixField(
            value(RPA_PRESENTATION_FIELD.nextPresPlanDate),
            timezone,
        ),
        decisionComment: [
            joinRpaMultiText(value(RPA_PRESENTATION_FIELD.ownerComment)),
            joinRpaMultiText(value(RPA_PRESENTATION_FIELD.managerComment)),
        ]
            .filter(Boolean)
            .join('\n'),
    };
}

/** Рабочих минут в дне портала. */
export const workingDayMinutes = (hours: PortalWorkingHours): number =>
    Math.round((hours.endHour - hours.startHour) * 60);

/**
 * Какое напоминание пора послать по ждущей заявке (решение владельца
 * 29.12.2026: через рабочий день и за три часа до презентации). Близкая
 * презентация важнее: о ней — в первую очередь.
 */
export function dueReminderOf(
    request: Pick<TmcRequestRow, 'movedAt' | 'deadline'>,
    now: Date,
    hours: PortalWorkingHours,
    timezone: ETimeZone,
): TmcReminderKind | null {
    const left = request.deadline
        ? request.deadline.toDayjs().valueOf() - now.getTime()
        : null;
    if (
        left !== null &&
        left > 0 &&
        left <= TMC_REMIND_HOURS_BEFORE * HOUR_MS
    ) {
        return TMC_REMINDER_KIND.soon;
    }
    if (!request.movedAt) return null;
    const waitingFrom = addWorkingMinutes(
        hours,
        request.movedAt,
        workingDayMinutes(hours),
        timezone,
    );
    return now.getTime() >= waitingFrom.getTime()
        ? TMC_REMINDER_KIND.waiting
        : null;
}

/** Чья очередь решать: менеджера — на его стадии, иначе руководителя. */
export const approverIdOf = (
    request: TmcRequestRow,
    stageCode: string,
): number =>
    stageCode === RPA_PRESENTATION_MANAGER_STAGE_CODE && request.managerId
        ? request.managerId
        : request.ownerId || request.managerId;
