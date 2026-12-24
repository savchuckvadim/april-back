import { Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartService } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { PozvonRunService } from '../services/pozvon-run.service';
import { PozvonSettingsReader } from '../services/pozvon-settings.reader';
import { FakeBitrixOptions, fakeBitrix, FakeRow } from './fixtures/fake-bitrix';
import { CALL_GROUP_ID, fakePortal } from './fixtures/fake-portal';

/**
 * Прогон прозвона вместе с хвостами клиента — сквозной сценарий.
 *
 * Зачем: 24.12.2026 на gsr (компания 95857) прозвон увёл «ОП Основную»
 * роботу, а сделки ТМЦ и презентации, задача и элемент «Презентации»
 * остались открытыми. Владелец: должно быть как в холодном обзвоне с
 * `force`.
 */
const POZVON = 'C97:UC_YJOC8K';
const DOZVON = 'C97:UC_8144OL';
const SKIP = 'C97:UC_EEKDAI';
const MARK = '2026-12-24T11:13:00+03:00';
const DOMAIN = 'gsr.bitrix24.ru';
const TARGETS = [{ companyId: 77 }];

const PRES_INFO = {
    entityTypeId: 1074,
    ufKeyByCode: {
        PRES_COMPANY: 'ufCrm8PresCompany',
        PRES_BASE_DEAL: 'ufCrm8PresBaseDeal',
    },
    stageIdByCode: {
        pres_plan: 'DT1074_39:PLAN',
        pres_noresult: 'DT1074_39:NORESULT',
    },
};

/** Клиент с хвостами; основная — в переданной стадии. */
const clientWithTails = (baseStage: string): FakeBitrixOptions => {
    const deal = (ID: number, CATEGORY_ID: string, STAGE_ID: string) => ({
        ID,
        CATEGORY_ID,
        STAGE_ID,
        COMPANY_ID: '77',
        ASSIGNED_BY_ID: '187',
    });
    return {
        deals: [
            deal(10, '97', baseStage),
            deal(20, '103', 'C103:PLAN'),
            deal(21, '101', 'C101:PLAN'),
        ],
        companies: [
            {
                ID: 77,
                TITLE: 'ООО Ромашка',
                ASSIGNED_BY_ID: '187',
                UF_CRM_POZVON_Q: MARK,
            },
        ],
        tasks: [
            {
                ID: 300,
                STATUS: '2',
                GROUP_ID: CALL_GROUP_ID,
                RESPONSIBLE_ID: '187',
                UF_CRM_TASK: ['CO_77', 'D_10'],
            },
        ],
        items: [
            {
                id: 5,
                entityTypeId: 1074,
                stageId: 'DT1074_39:PLAN',
                assignedById: 187,
                ufCrm8PresBaseDeal: 'D_10',
            },
        ],
    };
};

const make = (data: FakeBitrixOptions) => {
    const fake = fakeBitrix(data);
    const pbx = {
        init: jest.fn(() =>
            Promise.resolve({ bitrix: fake.bitrix, PortalModel: fakePortal() }),
        ),
    } as unknown as PBXService;
    const appSettings = {
        resolve: jest.fn(() =>
            Promise.resolve({
                xoStartPozvonStage: POZVON,
                xoStartPozvonRestartStage: DOZVON,
                xoStartPozvonSkipStages: SKIP,
                xoStartBotUserIds: '643',
            }),
        ),
    } as unknown as PortalAppSettingsService;
    const smart = (info: unknown) => ({
        resolveInfo: jest.fn(() => Promise.resolve(info)),
    });
    return {
        fake,
        service: new PozvonRunService(
            pbx,
            new PozvonSettingsReader(appSettings),
            smart(PRES_INFO) as unknown as PbxPresentationSmartService,
            smart(null) as unknown as PbxZprSmartService,
        ),
    };
};

const expectTailsClosed = (fake: ReturnType<typeof fakeBitrix>): void => {
    expect(fake.task(300)?.STATUS).toBe('5');
    expect(fake.deal(20)?.STAGE_ID).toBe('C103:APOLOGY');
    expect(fake.deal(21)?.STAGE_ID).toBe('C101:APOLOGY');
    expect(fake.item(5)?.stageId).toBe('DT1074_39:NORESULT');
};

describe('PozvonRunService: хвосты клиента', () => {
    beforeEach(() => {
        for (const level of ['log', 'warn', 'error'] as const) {
            jest.spyOn(Logger.prototype, level).mockImplementation(
                () => undefined,
            );
        }
    });
    afterEach(() => jest.restoreAllMocks());

    it('отправка: хвосты закрыты ДО входа сделки в прозвон', async () => {
        const { fake, service } = make(clientWithTails('C97:COLD'));
        await service.run(DOMAIN, TARGETS, { label: 'окно' });
        expectTailsClosed(fake);
        expect(fake.deal(10)?.STAGE_ID).toBe(POZVON);
        const isBase = (write: FakeRow): boolean =>
            write.entity === 'deal' && write.id === 10;
        const start = fake.writes.findIndex(write =>
            isBase(write as unknown as FakeRow),
        );
        const tails = fake.writes
            .slice(start)
            .filter(
                write => write.entity === 'task' || write.entity === 'item',
            );
        expect(tails).toEqual([]);
    });

    it('в ленту компании — что закрыто, прежнему ответственному — одно уведомление', async () => {
        const { fake, service } = make(clientWithTails('C97:COLD'));
        await service.run(DOMAIN, TARGETS, { label: 'окно' });
        expect(fake.timeline).toHaveLength(1);
        expect(fake.timeline[0].to).toBe('company:77');
        expect(fake.timeline[0].text).toContain('передан роботу автодозвона');
        expect(fake.timeline[0].text).toContain(
            'сделок — 2, задач — 1, презентаций — 1',
        );
        expect(fake.pushes).toHaveLength(1);
        expect(fake.pushes[0].to).toBe('187');
        expect(fake.pushes[0].text).toContain('ООО Ромашка');
    });

    it('перезапуск тоже закрывает; повторный запуск ленту и людей не беспокоит', async () => {
        const { fake, service } = make(clientWithTails(POZVON));
        await service.run(DOMAIN, TARGETS, { label: 'окно' });
        expectTailsClosed(fake);
        expect(fake.timeline[0].text).toContain('перезапущен');

        await service.run(DOMAIN, TARGETS, { label: 'окно' });
        expect(fake.stageHistory.get(10)).toEqual([
            DOZVON,
            POZVON,
            DOZVON,
            POZVON,
        ]);
        expect(fake.timeline).toHaveLength(1);
        expect(fake.pushes).toHaveLength(1);
    });

    it('«перезапустить всех» закрывает хвосты так же, как точечный запуск', async () => {
        const { fake, service } = make(clientWithTails(DOZVON));
        await service.run(DOMAIN, TARGETS, {
            label: 'пачка 1/1',
            restartOnly: true,
        });
        expectTailsClosed(fake);
        expect(fake.deal(10)?.STAGE_ID).toBe(POZVON);
    });

    it('«Не трогать»: ни сделок, ни задач, ни элементов', async () => {
        const { fake, service } = make(clientWithTails(SKIP));
        const result = await service.run(DOMAIN, TARGETS, { label: 'окно' });
        expect(result.plan.skipped).toBe(1);
        expect(fake.writes).toEqual([]);
        expect(fake.timeline).toEqual([]);
        expect(fake.pushes).toEqual([]);
    });

    it('хвосты не прочитались — ничего не пишем, метка остаётся подстраховке', async () => {
        const { fake, service } = make({
            ...clientWithTails('C97:COLD'),
            failTaskList: true,
        });
        await expect(
            service.run(DOMAIN, TARGETS, { label: 'окно', clearMarkers: true }),
        ).rejects.toThrow('не прочитаны');
        expect(fake.writes).toEqual([]);
        expect(fake.company(77)?.UF_CRM_POZVON_Q).toBe(MARK);
    });

    it('preview называет хвосты и ничего не закрывает', async () => {
        const { fake, service } = make(clientWithTails('C97:COLD'));
        const plan = await service.preview(DOMAIN, TARGETS);
        expect(plan.rows[0].note).toContain(
            'закроем хвосты: сделок — 2, задач — 1, презентаций — 1',
        );
        expect(fake.writes).toEqual([]);
    });
});
