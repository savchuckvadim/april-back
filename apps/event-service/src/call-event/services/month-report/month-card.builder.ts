import { taskCrmBinding } from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import { PbxServiceMonthFieldCode as Field } from '@lib/portal-lib/pbx';
import { EnumOrkFieldCode } from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { OrkFieldResolver, OrkHistoryRowReader } from '../../../ork-history';
import { CallEventContext } from '../../lib/call-event.context';
import { roundMetric } from '../../lib/contact-metrics.util';
import { summarizeHistory } from '../../lib/history-totals';
import { ClientState } from '../client/client-state.reader';
import {
    dealValues,
    historyValues,
    nextDatesValues,
} from './month-card.values';
import {
    ClientContact,
    MonthCard,
    MonthCardValues,
    MonthReportSource,
} from './month-report.type';

/** Начало названия карточки: по нему её узнают среди карточек месяца. */
export const CARD_TITLE = {
    company: 'Компания: ',
    contact: 'Контакт: ',
} as const;

const average = (values: readonly number[]): number =>
    values.length
        ? values.reduce((sum, value) => sum + value, 0) / values.length
        : 0;

/** Собирает карточки месяца: по каждому контакту и по компании целиком. */
export class MonthCardBuilder {
    private readonly reader: OrkHistoryRowReader;

    constructor(
        private readonly ctx: CallEventContext,
        private readonly client: ClientState,
        private readonly source: MonthReportSource,
    ) {
        this.reader = new OrkHistoryRowReader(new OrkFieldResolver(ctx.list));
    }

    build(): MonthCard[] {
        return [
            ...this.source.contacts.map(contact => this.contactCard(contact)),
            this.companyCard(),
        ];
    }

    private contactCard(contact: ClientContact): MonthCard {
        const own = this.source.history.filter(
            row =>
                this.reader.crmId(
                    row,
                    EnumOrkFieldCode.ork_crm_contact,
                    'C',
                ) === contact.id,
        );
        return {
            contactId: contact.id,
            title: `${CARD_TITLE.contact}${contact.name}`,
            assignedById: contact.assignedById,
            values: {
                ...this.commonValues([contact]),
                ...historyValues(summarizeHistory(this.reader, own)),
                [Field.crm]: [this.companyLink()],
                [Field.crm_contact]: contact.id,
                [Field.type_client]: contact.type,
                [Field.position]: contact.position,
                [Field.phone]: contact.phones,
                [Field.email]: contact.emails,
            },
        };
    }

    /** Итоги компании — по всем её строкам, с контактом и без. */
    private companyCard(): MonthCard {
        const { company } = this.client;
        const { contacts, deal, productNames, history } = this.source;
        const contactLinks = contacts.map(({ id }) =>
            taskCrmBinding('CONTACT', id),
        );
        return {
            contactId: null,
            title: `${CARD_TITLE.company}${company.TITLE}`,
            assignedById: Number(company.ASSIGNED_BY_ID) || 0,
            values: {
                ...dealValues(this.ctx.portal, deal, productNames),
                ...this.commonValues(contacts),
                ...historyValues(summarizeHistory(this.reader, history)),
                [Field.crm]: [this.companyLink(), ...contactLinks],
                [Field.crm_contact]: contactLinks,
            },
        };
    }

    private commonValues(contacts: readonly ClientContact[]): MonthCardValues {
        const plan = average(contacts.map(contact => contact.callsPerMonth));
        const need = average(contacts.map(contact => contact.needDegree));
        return {
            ...nextDatesValues(this.client.tasks),
            [Field.responsible]: this.ctx.managerId,
            [Field.crm_company]: this.ctx.companyId,
            [Field.count_communication_plan]: roundMetric(plan),
            [Field.degree_need]: `${roundMetric(need)} %`,
        };
    }

    private companyLink(): string {
        return taskCrmBinding('COMPANY', this.ctx.companyId);
    }
}
