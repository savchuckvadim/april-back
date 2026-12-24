import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';
import { BulkDuplicateMatch } from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import {
    ImportCompanyDraft,
    ImportContactDraft,
} from '../../../group/import-draft.types';
import {
    ImportCompanyPlan,
    ImportWriteFieldMap,
} from '../../import-write.types';

export const company = (
    groupKey: string,
    patch: Partial<ImportCompanyDraft> = {},
): ImportCompanyDraft => ({
    groupKey,
    rowNumbers: [2],
    title: groupKey,
    inn: null,
    requisiteType: null,
    canCreateRequisite: false,
    ipPerson: null,
    region: null,
    legalAddress: null,
    source: null,
    segment: null,
    listName: null,
    amount: null,
    currency: 'RUB',
    competitors: [],
    comment: null,
    phones: [],
    emails: [],
    contacts: [],
    ...patch,
});

export const contact = (
    row: number,
    patch: Partial<ImportContactDraft> = {},
): ImportContactDraft => ({
    rowNumbers: [row],
    lastName: 'Иванов',
    name: 'Иван',
    secondName: null,
    position: 'Бухгалтер',
    phones: [{ value: '+79001234567', key: '9001234567' }],
    emails: [],
    ...patch,
});

export const plan = (
    index: number,
    patch: Partial<ImportCompanyPlan> = {},
): ImportCompanyPlan => ({
    groupKey: `k${index}`,
    index,
    action: 'create',
    responsibleId: 7,
    targetCompanyId: null,
    warnings: [],
    ...patch,
});

export const match = (
    patch: Partial<BulkDuplicateMatch>,
): BulkDuplicateMatch => ({
    entityType: DuplicateEntityType.COMPANY,
    id: 1,
    title: 'Портал',
    assignedById: 1,
    via: 'inn',
    value: '7707083893',
    source: 'RQ_INN',
    ...patch,
});

/** Карта полей «как на garant»: всё сопоставлено. */
export const fullMap = (): ImportWriteFieldMap => ({
    fields: {
        region: { target: 'region', fieldName: 'UF_REGION', kind: 'string' },
        segment: { target: 'segment', fieldName: 'UF_SEGMENT', kind: 'string' },
        listName: { target: 'listName', fieldName: 'UF_LIST', kind: 'string' },
        listNameList: {
            target: 'listNameList',
            fieldName: 'UF_LIST_ENUM',
            kind: 'enumeration',
        },
        amount: { target: 'amount', fieldName: 'UF_AMOUNT', kind: 'money' },
        source: { target: 'source', fieldName: 'UF_SOURCE', kind: 'string' },
        competitors: {
            target: 'competitors',
            fieldName: 'UF_CONC',
            kind: 'enumerationMultiple',
        },
        competitorKit: {
            target: 'competitorKit',
            fieldName: 'UF_KIT',
            kind: 'string',
        },
        competitorRaw: {
            target: 'competitorRaw',
            fieldName: 'UF_RAW',
            kind: 'string',
        },
        inn: { target: 'inn', fieldName: 'UF_INN', kind: 'string' },
        innPool: {
            target: 'innPool',
            fieldName: 'UF_INN_POOL',
            kind: 'stringMultiple',
        },
        contactAmount: {
            target: 'contactAmount',
            fieldName: 'UF_C_AMOUNT',
            kind: 'money',
        },
        contactCompetitors: {
            target: 'contactCompetitors',
            fieldName: 'UF_C_CONC',
            kind: 'enumerationMultiple',
        },
        contactCompetitorKit: {
            target: 'contactCompetitorKit',
            fieldName: 'UF_C_KIT',
            kind: 'string',
        },
        contactCompetitorRaw: {
            target: 'contactCompetitorRaw',
            fieldName: 'UF_C_RAW',
            kind: 'string',
        },
    },
    competitorItemIds: { kons_plus: 11, other: 99 },
    contactCompetitorItemIds: { kons_plus: 111, other: 199 },
    listNameItemIds: { salesmax: 525 },
});
