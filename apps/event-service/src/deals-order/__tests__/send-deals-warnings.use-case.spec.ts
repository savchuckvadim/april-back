import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PBXService } from '@/modules/pbx';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { SERVICE_CRON_LEGACY_DOMAIN as GSR } from '../../cron-portals/service-cron-portals';
import {
    CONTRACT,
    DOMAIN,
    servicePortal,
} from '../../service-deals/__tests__/helpers/service-funnel.fixture';
import { formatDealCheck } from '../lib/deal-check-summary.util';
import {
    CompanyInfoService,
    DealContractPeriodService,
    DealGroupingService,
    DealMessageService,
    DealProblemsService,
    DealWarningsBbcodeFormatterService,
    UserInfoService,
} from '../services';
import { SendDealsWarningsUseCase } from '../usecases/send-deals-warnings.use-case';

const [ANNA, BORIS, HEAD] = ['11', '12', '90'];

const deal = (
    ID: string,
    ASSIGNED_BY_ID: string,
    COMPANY_ID: string,
    [from, to]: readonly [string, string],
): IBXDeal =>
    ({
        ID,
        ASSIGNED_BY_ID,
        COMPANY_ID,
        [CONTRACT.start]: from,
        [CONTRACT.end]: to,
    }) as unknown as IBXDeal;

const YEAR = [
    '2027-01-01T03:00:00+03:00',
    '2027-12-31T03:00:00+03:00',
] as const;
/** У Анны — сделка без начала договора; у Бориса и Анны — дубль компании 7. */
const DEALS = [
    deal('1', ANNA, '5', ['', YEAR[1]]),
    deal('2', ANNA, '7', YEAR),
    deal('3', BORIS, '7', YEAR),
    deal('4', BORIS, '8', YEAR),
];

describe('пятничная проверка сервисных сделок', () => {
    const setup = (
        deals: IBXDeal[],
        recipients = '',
        closed: string[] = [],
    ) => {
        const sent: { domain: string; userId: string; text: string }[] = [];
        const all = jest.fn().mockResolvedValue(deals);
        const pbx = {
            init: () =>
                Promise.resolve({
                    bitrix: { deal: { all } } as unknown as BitrixService,
                    PortalModel: servicePortal(),
                }),
        } as unknown as PBXService;
        const useCase = new SendDealsWarningsUseCase(
            new DealProblemsService(
                pbx,
                new DealGroupingService(),
                new DealContractPeriodService(),
            ),
            {
                getCompanyTitlesMap: () =>
                    Promise.resolve(new Map([['7', 'Ромашка']])),
            } as unknown as CompanyInfoService,
            {
                getUserNamesMap: () =>
                    Promise.resolve(
                        new Map([[ANNA, { id: ANNA, name: 'Анна' }]]),
                    ),
            } as unknown as UserInfoService,
            {
                sendToUser: (domain: string, userId: string, text: string) => {
                    if (closed.includes(userId)) {
                        return Promise.reject(new Error('чат закрыт'));
                    }
                    sent.push({ domain, userId, text });
                    return Promise.resolve();
                },
            } as unknown as DealMessageService,
            new DealWarningsBbcodeFormatterService(),
            {
                resolve: () =>
                    Promise.resolve({ dealCheckReportUserIds: recipients }),
            } as unknown as PortalAppSettingsService,
        );
        return { useCase, sent, all };
    };

    it('каждому — его ошибки, получателю сводки — все; сделки читаются один раз', async () => {
        const { useCase, sent, all } = setup(DEALS, HEAD);
        const result = await useCase.execute(DOMAIN);

        expect(all).toHaveBeenCalledTimes(1);
        expect(sent.map(({ userId }) => userId)).toEqual([
            ANNA,
            BORIS,
            HEAD,
            HEAD,
        ]);
        expect(sent.every(({ domain }) => domain === DOMAIN)).toBe(true);
        const [anna, boris] = sent;
        expect(anna.text).toContain('Сотрудник: Анна');
        expect(anna.text).toContain('Пустое поле "действия договора с" — 1');
        expect(anna.text).toContain('Ромашка');
        expect(boris.text).toContain('пропусков по датам договора нет');
        expect(boris.text).toContain(
            'совпадают месяцы начала договора: 2027-01',
        );
        expect(result).toEqual({
            employees: 2,
            notified: 2,
            recipients: [HEAD],
            failed: [],
        });
    });

    it('закрытый чат одного не лишает списков остальных', async () => {
        const { useCase, sent } = setup(DEALS, HEAD, [ANNA]);
        const result = await useCase.execute(DOMAIN);

        expect(sent.map(({ userId }) => userId)).toEqual([BORIS, HEAD, HEAD]);
        expect(result).toMatchObject({
            employees: 2,
            notified: 1,
            failed: [{ userId: ANNA, error: 'чат закрыт' }],
        });
        expect(formatDealCheck(DOMAIN, result)).toContain(
            `https://${DOMAIN}/company/personal/user/${ANNA}/ — чат закрыт`,
        );
    });

    it('ошибок нет — об этом узнаёт только получатель сводки', async () => {
        const { useCase, sent } = setup([DEALS[3]], HEAD);
        const result = await useCase.execute(DOMAIN);
        expect(sent).toHaveLength(1);
        expect(sent[0]).toMatchObject({ userId: HEAD });
        expect(sent[0].text).toContain('Нарушений не найдено');
        expect(formatDealCheck(DOMAIN, result)).toContain(
            'Ошибок в сделках нет',
        );
    });

    it('получатели не выбраны: на gsr — прежний, на других порталах — никто', async () => {
        const gsr = setup([]);
        await gsr.useCase.execute(GSR);
        expect(gsr.sent.map(({ userId }) => userId)).toEqual(['187']);

        const other = setup([]);
        const result = await other.useCase.execute(DOMAIN);
        expect(other.sent).toEqual([]);
        expect(formatDealCheck(DOMAIN, result)).toContain(
            'Получатели сводки не выбраны',
        );
    });
});
