/**
 * Портал-фикстура хранилища: список «ОП KPI» со всеми полями, которые
 * берёт хранилище, и построитель сырых элементов lists.element.get
 * (значения — объекты `{ nN: value }`, как отдаёт Битрикс).
 */
import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import {
    fieldItem,
    listField,
} from '../../report/__tests__/fixtures/kpi-list.fixture';

export const ACTION_IDS = {
    plan: 11,
    done: 12,
    act_send: 13,
    pound: 15,
} as const;

export const TYPE_IDS = {
    xo: 21,
    call: 22,
    presentation: 23,
    presentation_uniq: 24,
    ev_offer: 25,
    site: 28,
    call_in_progress: 29,
    come_call: 30,
} as const;

export type FixtureActionCode = keyof typeof ACTION_IDS;
export type FixtureTypeCode = keyof typeof TYPE_IDS;

/**
 * Поля списка: тип и действие — коды без префикса (их сравнивает отчёт),
 * пункт результата — с префиксом списка (хранилище пишет его сырым, как
 * пункт отчёта).
 */
export const DAY_STORE_LIST_FIELDS: IField[] = [
    listField('sales_kpi_event_action', 'PROPERTY_100', [
        fieldItem('plan', 'План', ACTION_IDS.plan),
        fieldItem('done', 'Факт', ACTION_IDS.done),
        fieldItem('act_send', 'Отправлено', ACTION_IDS.act_send),
        fieldItem('pound', 'Перенос', ACTION_IDS.pound),
    ]),
    listField('sales_kpi_event_type', 'PROPERTY_101', [
        fieldItem('xo', 'Холодный звонок', TYPE_IDS.xo),
        fieldItem('call', 'Звонок', TYPE_IDS.call),
        fieldItem('come_call', 'Входящий звонок', TYPE_IDS.come_call),
        fieldItem(
            'call_in_progress',
            'Звонок по решению',
            TYPE_IDS.call_in_progress,
        ),
        fieldItem('site', 'Заявка с сайта', TYPE_IDS.site),
        fieldItem('presentation', 'Презентация', TYPE_IDS.presentation),
        fieldItem(
            'presentation_uniq',
            'През. уникальная',
            TYPE_IDS.presentation_uniq,
        ),
        fieldItem('ev_offer', 'КП', TYPE_IDS.ev_offer),
    ]),
    listField('sales_kpi_responsible', 'PROPERTY_102'),
    listField('sales_kpi_event_date', 'PROPERTY_103'),
    listField('sales_kpi_plan_date', 'PROPERTY_104'),
    listField('sales_kpi_tags', 'PROPERTY_105'),
    listField('sales_kpi_client_type', 'PROPERTY_106'),
    listField('sales_kpi_crm', 'PROPERTY_107'),
    listField('sales_kpi_crm_company', 'PROPERTY_108'),
    listField('sales_kpi_event_title', 'PROPERTY_109'),
    listField('sales_kpi_op_result_status', 'PROPERTY_110', [
        fieldItem('sales_kpi_op_call_result_yes', 'Результативно', 31),
    ]),
];

export const DAY_STORE_LIST = {
    group: 'sales',
    type: 'kpi',
    bitrixId: '55',
    bitrixfields: DAY_STORE_LIST_FIELDS,
};

/** Слепок портала: только getListByCode. */
export const dayStorePortalModel = (): never =>
    ({ getListByCode: () => DAY_STORE_LIST }) as never;

/** Запись списка для фикстуры. */
export interface FixtureRecord {
    id: number;
    type?: FixtureTypeCode;
    action?: FixtureActionCode;
    user: number;
    /** Дата события в формате Битрикса `DD.MM.YYYY HH:mm:ss`. */
    date: string;
    plan?: string;
    tags?: string[];
    clientType?: string;
    crm?: string[];
    company?: string;
    /** Текст поля «Название» — хранилище его не читает (проверка этого). */
    title?: string;
    resultYes?: boolean;
}

/** Значения свойства так, как их отдаёт lists.element.get. */
const values = (list: readonly string[]): Record<string, string> =>
    Object.fromEntries(list.map((value, index) => [`n${index}`, value]));

export function listRow(record: FixtureRecord): ListElementRow {
    const row: ListElementRow = {
        ID: String(record.id),
        NAME: `Запись ${record.id}`,
        PROPERTY_102: values([String(record.user)]),
        PROPERTY_103: values([record.date]),
    };
    if (record.type) row.PROPERTY_101 = values([String(TYPE_IDS[record.type])]);
    if (record.action) {
        row.PROPERTY_100 = values([String(ACTION_IDS[record.action])]);
    }
    if (record.plan) row.PROPERTY_104 = values([record.plan]);
    if (record.tags) row.PROPERTY_105 = values(record.tags);
    if (record.clientType) row.PROPERTY_106 = values([record.clientType]);
    if (record.crm) row.PROPERTY_107 = values(record.crm);
    if (record.company) row.PROPERTY_108 = values([record.company]);
    if (record.title) row.PROPERTY_109 = values([record.title]);
    if (record.resultYes) row.PROPERTY_110 = values(['31']);
    return row;
}

const user = (id: number, name: string): BXUserDto =>
    ({ ID: String(id), NAME: name, LAST_NAME: 'Тестов' }) as BXUserDto;

/** Отдел отчёта: два сотрудника. */
export const DAY_STORE_DEPARTAMENT: BXUserDto[] = [
    user(7, 'Анна'),
    user(8, 'Борис'),
];
