import { Logger } from '@nestjs/common';
import { buildCallReportSmartFields } from '../../services/call-report-smart-fields.builder';
import { CallReportSmartInfo } from '../../services/call-report-smart-resolver.service';
import {
    CallReportSmartItemInput,
    CallReportSmartWriteMode,
} from '../../services/call-report-smart-writer.types';

/**
 * Общая фикстура спеков сборки полей карточки разбора: смарт с ключами по
 * typeId 128 (ufCrm128…), тихий журнал и сборка полей в нужном режиме.
 */

export const SMART_INFO: CallReportSmartInfo = {
    entityTypeId: 1056,
    typeId: 128,
    ufKeyByCode: {},
    enumItems: {
        CALL_TYPE: { presentation: 51, cold: 50 },
        KPI_ITEM_STATUS: { confirmed: 60 },
        HISTORY_ITEM_STATUS: { suspected: 71 },
        COACHING_PRIORITY: { urgent: 97 },
        COMPLIANCE_SEVERITY: { high: 98 },
    },
};

const quietLogger = { log: jest.fn(), warn: jest.fn() } as unknown as Logger;

/** Поля запроса по входу (activityId подставляется) в режиме записи. */
export const fieldsOf = (
    input: Partial<CallReportSmartItemInput>,
    mode: CallReportSmartWriteMode,
): Record<string, unknown> =>
    buildCallReportSmartFields(
        { activityId: '101', ...input },
        SMART_INFO,
        quietLogger,
        mode,
    ) as Record<string, unknown>;

/** Поля без названия: у создания без паспорта звонка оно техническое. */
export const withoutTitle = (
    fields: Record<string, unknown>,
): Record<string, unknown> => {
    const rest = { ...fields };
    delete rest.title;
    return rest;
};

/** Галочки чек-листов «Хвост» и 5К (итоги и пункты) — UF-ключи. */
export const CHECKLIST_BOOL_KEYS = [
    'ufCrm128HvostDone',
    'ufCrm128HvostDesire',
    'ufCrm128HvostOffered',
    'ufCrm128HvostPriceReaction',
    'ufCrm128HvostDecisionProcess',
    'ufCrm128HvostDecisionWay',
    'ufCrm128FiveKDone',
    'ufCrm128FiveKClient',
    'ufCrm128FiveKCompany',
    'ufCrm128FiveKColleagues',
    'ufCrm128FiveKCompetitor',
    'ufCrm128FiveKCriteria',
] as const;

/** Поля разбора чек-листов — UF-ключи. */
export const CHECKLIST_TEXT_KEYS = [
    'ufCrm128HvostAnalysis',
    'ufCrm128FiveKAnalysis',
] as const;
