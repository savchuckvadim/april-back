import { ClientContactReader } from '../services/month-report/client-contact.reader';
import { FakeServicePortal } from './helpers/fake-service-portal';
import {
    eventContext,
    portalModel,
    ufName,
} from './helpers/service-portal.fixture';

const reader = (portal: FakeServicePortal, model = portal.model) =>
    new ClientContactReader(portal.bitrix, eventContext(undefined, model));

describe('контакты компании для карточки месяца', () => {
    it('все телефоны и почта, тип по-русски, частота и потребности числом', async () => {
        const portal = new FakeServicePortal();
        portal.contacts.push({
            ID: '15',
            NAME: 'Анна',
            ASSIGNED_BY_ID: '6',
            POST: 'Бухгалтер',
            TYPE_ID: 'CLIENT',
            PHONE: [{ VALUE: '+70000000001' }, { VALUE: '+70000000002' }],
            EMAIL: [{ VALUE: 'anna@example.com' }],
            [ufName('ork_call_frequency')]: '701',
            [ufName('ork_needs')]: '801',
        });
        portal.contactOptions
            .set(ufName('ork_call_frequency'), [
                { ID: '701', VALUE: 'два раза в месяц' },
            ])
            .set(ufName('ork_needs'), [{ ID: '801', VALUE: 'удовлетворены' }]);
        expect(await reader(portal).load([15])).toEqual([
            {
                id: 15,
                name: 'Анна',
                assignedById: 6,
                position: 'Бухгалтер',
                type: 'Клиенты',
                phones: '+70000000001, +70000000002',
                emails: 'anna@example.com',
                callsPerMonth: 2,
                needDegree: 99,
            },
        ]);
    });

    it('пустая карточка и полей на портале нет — нули и «Другое»', async () => {
        const portal = new FakeServicePortal();
        portal.contacts.push({ ID: '15' });
        expect(await reader(portal).load([15])).toEqual([
            {
                id: 15,
                name: '',
                assignedById: 0,
                position: '',
                type: 'Другое',
                phones: '',
                emails: '',
                callsPerMonth: 0,
                needDegree: 0,
            },
        ]);
    });

    it('имя поля берётся из портала, если оно там своё', async () => {
        const portal = new FakeServicePortal();
        const model = portalModel({
            contact: {
                bitrixfields: [
                    { code: 'ork_needs', bitrixId: '123456', items: [] },
                ],
            } as never,
        });
        portal.contacts.push({ ID: '15', UF_CRM_123456: '801' });
        portal.contactOptions.set('UF_CRM_123456', [
            { ID: '801', VALUE: 'почти удовлетворены' },
        ]);
        const [contact] = await reader(portal, model).load([15]);
        expect(contact.needDegree).toBe(66);
    });

    it('контактов нет — Битрикс не спрашиваем', async () => {
        const portal = new FakeServicePortal();
        expect(await reader(portal).load([])).toEqual([]);
        expect(portal.sent).toEqual([]);
    });
});
