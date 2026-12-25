import { ImportColumnKey } from '../columns/import-column.const';
import {
    IMPORT_FIELD_TARGET,
    ImportFieldTarget,
} from '../write/import-field-target.const';

/** Сущность Битрикса, в которую уходит колонка. */
export const IMPORT_DESTINATION_ENTITIES = [
    'company',
    'contact',
    'requisite',
] as const;
export type ImportDestinationEntity =
    (typeof IMPORT_DESTINATION_ENTITIES)[number];
export const IMPORT_DESTINATION_ENTITY = Object.freeze({
    company: 'company',
    contact: 'contact',
    requisite: 'requisite',
} as const satisfies { [Entity in ImportDestinationEntity]: Entity });

/**
 * Куда пишет колонка: стандартное поле сущности (есть на любом портале) или
 * цель карты полей — поле компании или контакта, которое ставится нашим или сопоставляется
 * с полем портала (его наличие проверяется по живым полям).
 */
export type ImportColumnDestinationSpec =
    | {
          kind: 'standard';
          entity: ImportDestinationEntity;
          /** Название поля по-русски, как в карточке Битрикса. */
          title: string;
      }
    | { kind: 'target'; target: ImportFieldTarget };

const { company, contact, requisite } = IMPORT_DESTINATION_ENTITY;

const standard = (
    entity: ImportDestinationEntity,
    title: string,
): ImportColumnDestinationSpec => ({ kind: 'standard', entity, title });

const field = (target: ImportFieldTarget): ImportColumnDestinationSpec => ({
    kind: 'target',
    target,
});

/**
 * Колонка импорта → куда её значения попадут в Битриксе. Совпадает с тем,
 * что делает запись (import-company-commands.builder,
 * import-company-fields.builder и import-contact-fields.builder): при правке записи правится и эта карта.
 */
export const IMPORT_COLUMN_DESTINATIONS: Readonly<
    Record<ImportColumnKey, readonly ImportColumnDestinationSpec[]>
> = {
    title: [standard(company, 'Название')],
    inn: [
        field(IMPORT_FIELD_TARGET.inn),
        field(IMPORT_FIELD_TARGET.innPool),
        standard(requisite, 'ИНН'),
    ],
    region: [field(IMPORT_FIELD_TARGET.region)],
    legalAddress: [standard(requisite, 'Юридический адрес')],
    specialistCityPhone: [standard(contact, 'Телефон')],
    specialistMobilePhone: [standard(contact, 'Телефон')],
    companyPhone: [standard(company, 'Телефон')],
    specialistEmail: [standard(contact, 'E-mail')],
    companyEmail: [standard(company, 'E-mail')],
    source: [field(IMPORT_FIELD_TARGET.source)],
    comment: [standard(company, 'Комментарий')],
    currency: [
        field(IMPORT_FIELD_TARGET.amount),
        field(IMPORT_FIELD_TARGET.contactAmount),
    ],
    amount: [
        field(IMPORT_FIELD_TARGET.amount),
        field(IMPORT_FIELD_TARGET.contactAmount),
    ],
    segment: [field(IMPORT_FIELD_TARGET.segment)],
    listName: [
        field(IMPORT_FIELD_TARGET.listName),
        field(IMPORT_FIELD_TARGET.listNameList),
    ],
    competitor: [
        field(IMPORT_FIELD_TARGET.competitors),
        field(IMPORT_FIELD_TARGET.competitorKit),
        field(IMPORT_FIELD_TARGET.competitorRaw),
        field(IMPORT_FIELD_TARGET.contactCompetitors),
        field(IMPORT_FIELD_TARGET.contactCompetitorKit),
        field(IMPORT_FIELD_TARGET.contactCompetitorRaw),
    ],
    position: [standard(contact, 'Должность')],
    fullName: [standard(contact, 'Фамилия, имя, отчество')],
};
