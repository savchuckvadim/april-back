import { IBXItem } from '@/modules/bitrix';
import { PBX_SERVICE_MONTH_SMART_NAME } from '@lib/portal-lib/pbx';
import { MonthCardWriter } from '../services/month-report/month-card.writer';
import { MonthCard } from '../services/month-report/month-report.type';
import { FakeServicePortal } from './helpers/fake-service-portal';
import { monthField } from './helpers/service-portal.fixture';

const personCard = (contactId: number): MonthCard => ({
    contactId,
    title: 'Контакт: Анна',
    assignedById: 6,
    values: { crm_contact: contactId, count_call: 3 },
});
const companyCard: MonthCard = {
    contactId: null,
    title: 'Компания: Ромашка',
    assignedById: 6,
    values: { crm_contact: ['C_15'], count_call: 4 },
};

const existing = (id: number, title: string, link?: unknown): IBXItem =>
    ({ id, title, [monthField('crm_contact')]: link }) as IBXItem;

describe('запись карточек месяца', () => {
    const write = async (
        cards: MonthCard[],
        found: IBXItem[],
        portal = new FakeServicePortal(),
    ): Promise<FakeServicePortal> => {
        const smart = portal.model.getSmartByName(PBX_SERVICE_MONTH_SMART_NAME);
        if (!smart) throw new Error('в поддельном портале нет смарта');
        await new MonthCardWriter(portal.bitrix, portal.model, smart).write(
            cards,
            found,
        );
        return portal;
    };

    it('карточки ещё нет — создаётся со всеми полями', async () => {
        const portal = await write([personCard(15), companyCard], []);
        expect(portal.sentMethods).toEqual([['item.add', 'item.add']]);
        expect(portal.cards[0]).toMatchObject({
            title: 'Контакт: Анна',
            assignedById: 6,
            contactId: 15,
            [monthField('crm_contact')]: 15,
            [monthField('count_call')]: 3,
        });
        expect(portal.cards[1].contactId).toBeUndefined();
    });

    it.each([
        ['числом', 15],
        ['строкой', '15'],
        ['ссылкой', 'C_15'],
        ['списком', ['C_15']],
    ])('контакт карточки задан %s — она узнаётся', async (_, link) => {
        const portal = await write(
            [personCard(15)],
            [
                existing(1, 'Контакт: Анна', 16),
                existing(2, 'Контакт: Анна', link),
            ],
        );
        expect(portal.sent[0]).toMatchObject([
            {
                method: 'item.update',
                args: [2, 1038, { title: 'Контакт: Анна' }],
            },
        ]);
    });

    it('компанию переименовали — её карточка обновляется, а не создаётся вторая', async () => {
        const portal = await write(
            [companyCard],
            [
                existing(1, 'Контакт: Анна', 15),
                existing(2, 'Компания: Василёк', ['C_15']),
            ],
        );
        expect(portal.sent[0]).toMatchObject([
            { method: 'item.update', args: [2, 1038, {}] },
        ]);
    });

    it('не записалась одна — исключение с числом и причиной', async () => {
        const portal = new FakeServicePortal();
        portal.errors.set('card_company', 'ACCESS_DENIED');
        await expect(
            write([personCard(15), companyCard], [], portal),
        ).rejects.toThrow('карточки месяца, 1 из 2 — ACCESS_DENIED');
        expect(portal.cards).toHaveLength(1);
    });
});
