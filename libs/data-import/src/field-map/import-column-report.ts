import { ImportColumnKey } from '../columns/import-column.const';
import { ImportPreviewColumns } from '../preview/import-preview.types';
import {
    IMPORT_FIELD_TARGET_LABEL,
    ImportFieldTarget,
} from '../write/import-field-target.const';
import {
    IMPORT_COLUMN_DESTINATIONS,
    IMPORT_DESTINATION_ENTITY,
    ImportColumnDestinationSpec,
    ImportDestinationEntity,
} from './import-column-destination.const';
import {
    IMPORT_FIELD_STATUS,
    ImportFieldReportRow,
} from './import-field-report';
import { importTargetOwnField } from './import-own-field';

/** Что будет с одним назначением колонки. */
export const IMPORT_DESTINATION_OUTCOMES = [
    'write',
    'no_field',
    'unchecked',
] as const;
export type ImportDestinationOutcome =
    (typeof IMPORT_DESTINATION_OUTCOMES)[number];

/** Почему поля нет: нет совсем, другого типа, есть, но не подключено. */
export const IMPORT_DESTINATION_PROBLEMS = [
    'missing',
    'wrong_type',
    'not_connected',
] as const;
export type ImportDestinationProblem =
    (typeof IMPORT_DESTINATION_PROBLEMS)[number];

/**
 * Итог колонки файла: запишем; пропустим — поля нет на портале; поля не
 * проверены (портал не ответил); колонку не распознали; колонка пустая.
 */
export const IMPORT_COLUMN_OUTCOMES = [
    'write',
    'no_field',
    'unchecked',
    'unrecognized',
    'empty',
] as const;
export type ImportColumnOutcome = (typeof IMPORT_COLUMN_OUTCOMES)[number];
export const IMPORT_COLUMN_OUTCOME = Object.freeze({
    write: 'write',
    no_field: 'no_field',
    unchecked: 'unchecked',
    unrecognized: 'unrecognized',
    empty: 'empty',
} as const satisfies { [Outcome in ImportColumnOutcome]: Outcome });

/** Одно место в Битриксе, куда уходит колонка. */
export interface ImportColumnDestination {
    entity: ImportDestinationEntity;
    /** Название поля: стандартного — по-русски, поля портала — с портала. */
    fieldTitle: string;
    /** UF-имя поля компании портала; стандартное поле или поля нет — null. */
    fieldName: string | null;
    outcome: ImportDestinationOutcome;
    /** Почему пропустим (только для no_field). */
    problem: ImportDestinationProblem | null;
}

/** Колонка файла напротив того, куда она запишется. */
export interface ImportColumnReportRow {
    /** Заголовок колонки как в файле. */
    header: string;
    /** Наша колонка; не распознали — null. */
    key: ImportColumnKey | null;
    title: string | null;
    /** Заполненных строк; неизвестно (старая загрузка, не распознана) — null. */
    filledRows: number | null;
    outcome: ImportColumnOutcome;
    destinations: ImportColumnDestination[];
}

export interface ImportColumnReportInput {
    columns: ImportPreviewColumns;
    /** Отчёт карты полей портала; null — портал не ответил. */
    fields: readonly ImportFieldReportRow[] | null;
}

const COMPANY = IMPORT_DESTINATION_ENTITY.company;

/** Наше название цели: имя нашего поля или подпись колонки. */
function targetTitle(target: ImportFieldTarget): string {
    return (
        importTargetOwnField(target)?.name ?? IMPORT_FIELD_TARGET_LABEL[target]
    );
}

function problemOf(row: ImportFieldReportRow): ImportDestinationProblem {
    if (row.mapping) return row.mapping.exists ? 'wrong_type' : 'missing';
    const own = row.ownField;
    if (own?.onPortal && !own.inPortalModel) return 'not_connected';
    return own?.onPortal ? 'wrong_type' : 'missing';
}

/** Цель карты полей → назначение; цель без своего поля и сопоставления — null. */
function targetDestination(
    target: ImportFieldTarget,
    fields: readonly ImportFieldReportRow[] | null,
): ImportColumnDestination | null {
    const own = importTargetOwnField(target);
    if (!fields) {
        if (!own) return null;
        return {
            entity: COMPANY,
            fieldTitle: own.name,
            fieldName: null,
            outcome: 'unchecked',
            problem: null,
        };
    }
    const row = fields.find(item => item.target === target);
    if (!row || (!row.mapping && !row.ownField)) return null;
    if (row.status === IMPORT_FIELD_STATUS.mapped && row.mapping) {
        const { fieldName, title } = row.mapping;
        return {
            entity: COMPANY,
            fieldTitle: title ?? fieldName,
            fieldName,
            outcome: 'write',
            problem: null,
        };
    }
    if (row.status === IMPORT_FIELD_STATUS.our_installed && row.ownField) {
        return {
            entity: COMPANY,
            fieldTitle: row.ownField.name,
            fieldName: row.ownField.fieldName,
            outcome: 'write',
            problem: null,
        };
    }
    return {
        entity: COMPANY,
        fieldTitle: row.mapping?.title ?? targetTitle(target),
        fieldName: null,
        outcome: 'no_field',
        problem: problemOf(row),
    };
}

function destinationOf(
    spec: ImportColumnDestinationSpec,
    fields: readonly ImportFieldReportRow[] | null,
): ImportColumnDestination | null {
    if (spec.kind === 'target') return targetDestination(spec.target, fields);
    return {
        entity: spec.entity,
        fieldTitle: spec.title,
        fieldName: null,
        outcome: 'write',
        problem: null,
    };
}

function outcomeOf(
    filledRows: number | null,
    destinations: readonly ImportColumnDestination[],
): ImportColumnOutcome {
    if (filledRows === 0) return IMPORT_COLUMN_OUTCOME.empty;
    if (destinations.some(item => item.outcome === 'write'))
        return IMPORT_COLUMN_OUTCOME.write;
    if (destinations.some(item => item.outcome === 'unchecked'))
        return IMPORT_COLUMN_OUTCOME.unchecked;
    return IMPORT_COLUMN_OUTCOME.no_field;
}

/**
 * Колонки файла → куда каждая запишется в Битриксе и что с ней будет:
 * распознанные — в порядке файла, затем нераспознанные. Поля компании
 * сверяются с отчётом карты полей (тот же, что в настройках портала и в
 * проверке перед записью). Чистая функция: в Битрикс не ходит.
 */
export function buildImportColumnReport(
    input: ImportColumnReportInput,
): ImportColumnReportRow[] {
    const recognized = input.columns.recognized.map(column => {
        const destinations = IMPORT_COLUMN_DESTINATIONS[column.key].flatMap(
            spec => destinationOf(spec, input.fields) ?? [],
        );
        const filledRows = column.filledRows ?? null;
        return {
            header: column.header,
            key: column.key,
            title: column.title,
            filledRows,
            outcome: outcomeOf(filledRows, destinations),
            destinations,
        };
    });
    const unrecognized = input.columns.unrecognized.map(header => ({
        header,
        key: null,
        title: null,
        filledRows: null,
        outcome: IMPORT_COLUMN_OUTCOME.unrecognized,
        destinations: [],
    }));
    return [...recognized, ...unrecognized];
}
