import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { DuplicateEntityType, SEARCH_VIA } from '../type/duplicate.type';
import {
    BULK_VIA,
    BulkDuplicateEntityType,
    BulkDuplicateQuery,
    BulkDuplicateVia,
} from './bulk-duplicate.types';
import {
    chunked,
    collectBulkValues,
    findByCommPhones,
} from './bulk-value.util';
import { APRIL_IMPORT_ORIGIN_FIELDS } from './import-origin.const';

/** Как разбирать ответ команды. */
export const BULK_SHAPE = {
    requisite: 'requisite',
    companyInn: 'companyInn',
    findByComm: 'findByComm',
    companyTitle: 'companyTitle',
    entityById: 'entityById',
} as const;
export type BulkShape = (typeof BULK_SHAPE)[keyof typeof BULK_SHAPE];

export interface BulkCommandMeta {
    shape: BulkShape;
    /** Признак поиска; у дозапроса сущностей по ID не задан. */
    via?: BulkDuplicateVia;
    /** Чем ищем: `RQ_INN`, `UF_CRM_…`, `findbycomm`, `=TITLE`, `ID`. */
    source: string;
    /** Значения, которые искали (или ID при дозапросе). */
    values: string[];
    /** Тип списка (компания/контакт) — у списков и дозапросов. */
    entityType?: BulkDuplicateEntityType;
}

export interface BulkCommand {
    /** Синтетический ключ (`b0`, `b1`…): спецсимволы в ключе ломают batch. */
    cmd: string;
    method: string;
    params: Record<string, unknown>;
    meta: BulkCommandMeta;
}

/** Страница списка Битрикса: столько строк — значит, могли быть ещё. */
export const BULK_LIST_PAGE = 50;
/**
 * Значений в одном фильтре-массиве. С запасом меньше страницы: у ИНН бывает
 * пара реквизитов, у названия — пара однофамильцев. Переполнение ловится
 * отдельно и пересылается по одному значению.
 */
export const BULK_VALUES_CHUNK = 25;

const ORIGIN_SELECT = [
    APRIL_IMPORT_ORIGIN_FIELDS.originatorId,
    APRIL_IMPORT_ORIGIN_FIELDS.originId,
];
export const BULK_SELECT: Record<BulkDuplicateEntityType, string[]> = {
    [DuplicateEntityType.COMPANY]: [
        'ID',
        'TITLE',
        'ASSIGNED_BY_ID',
        ...ORIGIN_SELECT,
    ],
    [DuplicateEntityType.CONTACT]: [
        'ID',
        'NAME',
        'LAST_NAME',
        'SECOND_NAME',
        'ASSIGNED_BY_ID',
        'COMPANY_ID',
        ...ORIGIN_SELECT,
    ],
};
export const BULK_LIST_METHOD: Record<BulkDuplicateEntityType, string> = {
    [DuplicateEntityType.COMPANY]: 'crm.company.list',
    [DuplicateEntityType.CONTACT]: 'crm.contact.list',
};
/** Ключ фильтра точного названия (как правило склейки). */
export const BULK_TITLE_FILTER = '=TITLE';

/** Генератор синтетических ключей команд. */
export const createCmdSequence = (prefix = 'b'): (() => string) => {
    let seq = 0;
    return () => `${prefix}${seq++}`;
};

/** Значение в фильтр batch-команды: `&`, `+`, `%`, `#` ломают cmd-строку. */
const safe = (value: string): string => toBatchSafeText(value);

export interface BulkSearchPlanInput {
    queries: readonly BulkDuplicateQuery[];
    /** ИНН-поля компании портала (наши + найденные эвристикой + из настройки). */
    companyInnFields: readonly string[];
}

/**
 * Значения всех компаний → команды поиска. Чистая функция: «сколько
 * запросов стоит проверка» видно в тесте, а не на проде.
 */
export function buildBulkSearchPlan(
    input: BulkSearchPlanInput,
    nextCmd: () => string,
): BulkCommand[] {
    const values = collectBulkValues(input.queries);
    const commands: BulkCommand[] = [];

    for (const chunk of chunked(values.inn, BULK_VALUES_CHUNK)) {
        commands.push(requisiteCommand(nextCmd(), chunk));
        for (const field of input.companyInnFields) {
            commands.push(companyInnCommand(nextCmd(), field, chunk));
        }
    }
    // Один номер/почта на команду: ответ findbycomm не говорит, какое из
    // значений совпало, а импорту нужен именно совпавший номер.
    for (const [via, type] of [
        [BULK_VIA.phone, 'PHONE'],
        [BULK_VIA.email, 'EMAIL'],
    ] as const) {
        for (const value of values[via]) {
            commands.push(findByCommCommand(nextCmd(), via, type, value));
        }
    }
    for (const chunk of chunked(values.title, BULK_VALUES_CHUNK)) {
        commands.push(companyTitleCommand(nextCmd(), chunk));
    }
    return commands;
}

/** Команда, ответ которой упёрся в страницу, — по одной на значение. */
export function splitOverflowCommand(
    command: BulkCommand,
    nextCmd: () => string,
): BulkCommand[] {
    const { shape, source, values } = command.meta;
    if (values.length < 2) return [];
    return values.map(value => {
        if (shape === BULK_SHAPE.requisite) {
            return requisiteCommand(nextCmd(), [value]);
        }
        if (shape === BULK_SHAPE.companyInn) {
            return companyInnCommand(nextCmd(), source, [value]);
        }
        return companyTitleCommand(nextCmd(), [value]);
    });
}

/** Дозапрос сущностей по ID: название, ответственный, метка импорта. */
export function buildEntityByIdPlan(
    ids: ReadonlyMap<BulkDuplicateEntityType, readonly number[]>,
    nextCmd: () => string,
): BulkCommand[] {
    const commands: BulkCommand[] = [];
    for (const [entityType, list] of ids) {
        for (const chunk of chunked([...new Set(list)], BULK_LIST_PAGE)) {
            commands.push({
                cmd: nextCmd(),
                method: BULK_LIST_METHOD[entityType],
                params: {
                    filter: { ID: chunk },
                    select: BULK_SELECT[entityType],
                    start: -1,
                },
                meta: {
                    shape: BULK_SHAPE.entityById,
                    source: 'ID',
                    values: chunk.map(String),
                    entityType,
                },
            });
        }
    }
    return commands;
}

function requisiteCommand(cmd: string, inns: string[]): BulkCommand {
    return {
        cmd,
        method: 'crm.requisite.list',
        params: {
            // Без ENTITY_TYPE_ID: массив в нём Битрикс отвечает «Access
            // denied» (проба garant 11.12.2026); чужие типы отсеивает разбор.
            filter: { [SEARCH_VIA.RQ_INN]: inns },
            select: ['ID', 'ENTITY_TYPE_ID', 'ENTITY_ID', SEARCH_VIA.RQ_INN],
            start: -1,
        },
        meta: {
            shape: BULK_SHAPE.requisite,
            via: BULK_VIA.inn,
            source: SEARCH_VIA.RQ_INN,
            values: inns,
        },
    };
}

function companyInnCommand(
    cmd: string,
    field: string,
    inns: string[],
): BulkCommand {
    const entityType = DuplicateEntityType.COMPANY;
    return {
        cmd,
        method: BULK_LIST_METHOD[entityType],
        params: {
            filter: { [field]: inns },
            select: [...BULK_SELECT[entityType], field],
            start: -1,
        },
        meta: {
            shape: BULK_SHAPE.companyInn,
            via: BULK_VIA.inn,
            source: field,
            values: inns,
            entityType,
        },
    };
}

function findByCommCommand(
    cmd: string,
    via: BulkDuplicateVia,
    type: 'PHONE' | 'EMAIL',
    value: string,
): BulkCommand {
    return {
        cmd,
        method: 'crm.duplicate.findbycomm',
        params: {
            type,
            // Телефон — оба написания в одной команде (findByCommPhones).
            values:
                via === BULK_VIA.phone
                    ? findByCommPhones(value)
                    : [safe(value)],
        },
        meta: {
            shape: BULK_SHAPE.findByComm,
            via,
            source: SEARCH_VIA.FINDBYCOMM,
            values: [value],
        },
    };
}

function companyTitleCommand(cmd: string, titles: string[]): BulkCommand {
    const entityType = DuplicateEntityType.COMPANY;
    return {
        cmd,
        method: BULK_LIST_METHOD[entityType],
        params: {
            filter: { [BULK_TITLE_FILTER]: titles.map(safe) },
            select: BULK_SELECT[entityType],
            start: -1,
        },
        meta: {
            shape: BULK_SHAPE.companyTitle,
            via: BULK_VIA.title,
            source: BULK_TITLE_FILTER,
            values: titles,
            entityType,
        },
    };
}
