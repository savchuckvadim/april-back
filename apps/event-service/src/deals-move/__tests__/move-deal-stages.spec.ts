import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import { PBXService } from '@/modules/pbx';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PortalDealServiceStageCodeEnum as Stage } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { ScheduledJobData } from '../../cron-portals/scheduled-job';
import {
    CONTRACT,
    DOMAIN,
    FUNNEL_ID,
    servicePortal,
    stageId,
} from '../../service-deals/__tests__/helpers/service-funnel.fixture';
import { EventServiceMoveDealStagesProcessor } from '../processor/move-deal-stges.processor';
import { MoveDealStagesService } from '../services/move-deal-stages';

const NOW = new Date('2027-01-01T12:00:00+03:00');

describe('перенос сервисных сделок по стадиям', () => {
    let logs: jest.SpyInstance;
    let errors: jest.SpyInstance;

    beforeEach(() => {
        logs = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        errors = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    /** Портал с тремя сделками; `refused` Битрикс перенести не даёт. */
    const setup = (
        refused: readonly string[] = [],
        portal: PortalModel = servicePortal(),
    ) => {
        const updates = new Map<string, unknown>();
        const all = jest.fn().mockResolvedValue([
            {
                ID: '1',
                STAGE_ID: stageId(Stage.new),
                [CONTRACT.end]: '2027-01-10T03:00:00+03:00',
            },
            {
                ID: '2',
                STAGE_ID: stageId(Stage.in_work),
                [CONTRACT.end]: '2027-03-01T03:00:00+03:00',
            },
            { ID: '3', STAGE_ID: stageId(Stage.in_work), [CONTRACT.end]: '' },
        ]);
        const send = jest.fn(() => {
            const entries = [...updates.keys()];
            const isRefused = (cmd: string) => refused.includes(cmd);
            return Promise.resolve([
                {
                    result: Object.fromEntries(
                        entries
                            .filter(cmd => !isRefused(cmd))
                            .map(cmd => [cmd, true]),
                    ),
                    result_error: Object.fromEntries(
                        entries.filter(isRefused).map(cmd => [
                            cmd,
                            {
                                error: 'ACCESS_DENIED',
                                error_description: 'нет прав',
                            },
                        ]),
                    ),
                },
            ]);
        });
        const bitrix = {
            deal: { all },
            batch: {
                deal: {
                    update: (cmd: string, dealId: number, data: object) =>
                        updates.set(cmd, { dealId, ...data }),
                },
            },
            api: { callBatchWithConcurrency: send },
        };
        const init = jest
            .fn()
            .mockResolvedValue({ bitrix, PortalModel: portal });
        const service = new MoveDealStagesService({
            init,
        } as unknown as PBXService);
        return { service, init, all, updates, send };
    };

    it('читает рабочие стадии своего портала и переносит по сроку', async () => {
        const { service, init, all, updates } = setup();
        await service.moveDealStages(DOMAIN, NOW);

        expect(init).toHaveBeenCalledWith(DOMAIN);
        expect((all.mock.calls as unknown[][])[0][0]).toEqual({
            CATEGORY_ID: FUNNEL_ID,
            '@STAGE_ID': [
                'C18:NEW',
                'C18:WARM',
                'C18:PRESENTATION',
                'C18:DOCUMENT_SEND',
                'C18:IN_PROSRESS',
                'C18:MONEY_AWAIT',
            ],
        });
        expect([...updates.values()]).toEqual([
            { dealId: 1, STAGE_ID: 'C18:MONEY_AWAIT' },
            { dealId: 2, STAGE_ID: 'C18:DOCUMENT_SEND' },
        ]);
    });

    it('в Telegram — одна сводка: куда перенесено и что не вышло', async () => {
        await setup(['2']).service.moveDealStages(DOMAIN, NOW);

        expect(logs).toHaveBeenCalledTimes(1);
        const [text, meta] = logs.mock.calls[0] as [string, object];
        expect(meta).toEqual({ telegram: true, domain: DOMAIN });
        expect(text.split('\n')).toEqual([
            `🔀 Сервисные сделки по стадиям: ${DOMAIN}`,
            'Перенесено 1 из 3',
            '',
            '2 недели до конца договора: 1',
            `• https://${DOMAIN}/crm/deal/details/1/`,
            '',
            '⚠️ Не перенесены: 1',
            `• https://${DOMAIN}/crm/deal/details/2/ — ACCESS_DENIED: нет прав`,
        ]);
    });

    it('переносить нечего — ни команд, ни сообщения', async () => {
        const { service, all, send } = setup();
        all.mockResolvedValue([]);
        await service.moveDealStages(DOMAIN, NOW);
        expect(send).not.toHaveBeenCalled();
        expect(logs).not.toHaveBeenCalled();
    });

    it('на портале нет воронки «Сервис» — понятная ошибка в Telegram', async () => {
        const { service, all } = setup(
            [],
            servicePortal({ deals: [{ bitrixfields: [], categories: [] }] }),
        );
        const processor = new EventServiceMoveDealStagesProcessor(service);
        await expect(
            processor.handle({
                data: { domain: DOMAIN },
            } as Job<ScheduledJobData>),
        ).rejects.toThrow('нет воронки');
        expect(all).not.toHaveBeenCalled();
        expect(errors).toHaveBeenCalledWith(
            `Перенос сделок по стадиям ${DOMAIN}: не удалось — на портале нет воронки сделок «Сервис»`,
            { telegram: true, domain: DOMAIN },
        );
    });
});
