import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { EventReportContext } from '../services/context/event-report.context';
import { DealFlowResult } from '../services/deal/event-report-deal-flow.service';
import {
    parseCreatedDealId,
    resolveKpiRowRefs,
    SideFlowJobBuildInput,
    sideJobId,
} from '../services/post-flow/side-flow-job.base';
import { buildZprFlowJobs } from '../services/post-flow/zpr-flow-job.builder';
import { buildPresentationFlowJobs } from '../services/post-flow/presentation-flow-job.builder';

/**
 * Сборка джобов сайд-очередей.
 *
 * Раньше эти два десятка полей были продублированы в двух методах use-case,
 * а созданная отчётом план-задача до потоков не доезжала вовсе: элемент
 * плана оставался без привязки к задаче до СЛЕДУЮЩЕГО отчёта по ней.
 * Проверяем ровно это: состав kind'ов (включая перенос), единую базу полей
 * у обоих потоков и то, что `planTaskId` доехал в оба типа джоба.
 *
 * Спека одна на три файла сборки (`side-flow-job.base` + два билдера
 * потоков) намеренно: главный её кейс — «база совпадает у ЗПР и презентаций
 * поле в поле» — по определению перекрёстный, и разложить его по спекам
 * отдельных файлов нельзя, не потеряв сам инвариант.
 */
// В рантайме плагины dayjs расширяются при импорте @lib/shared/lib/date;
// юнит-тест воспроизводит это состояние явно (дедлайн плана форматируется
// в таймзоне портала).
dayjs.extend(utc);
dayjs.extend(timezone);

const makePortal = () => ({
    getTimezone: () => 'Europe/Moscow',
    // Снимок анкеты презентации читает поля портала; в этих кейсах
    // ни лида, ни базовой сделки нет — до полей дело не доходит.
    getEntityFieldByCode: () => undefined,
    getFieldBitrixId: () => '',
    getPortal: () => ({ domain: 'test.bitrix24.ru' }),
});

const makeCtx = (dto: Record<string, unknown>, init: object = {}) =>
    new EventReportContext(
        {
            domain: 'test.bitrix24.ru',
            operationId: 'op-1',
            ...dto,
        } as never,
        makePortal() as never,
        {
            entityType: 'company',
            entityId: 7,
            company: { ID: '7' },
            lead: null,
            currentBaseDeal: { ID: '101' },
            currentPresDeal: null,
            currentTmcDeal: null,
            currentTmcFromPresentation: null,
            currentTask: { id: 555 },
            ...init,
        } as never,
        new Date('2026-08-30T09:00:00.000Z'),
    );

const DEALS: DealFlowResult = {
    baseDealId: null,
    newPlanPresDealId: null,
    newUnplannedPresDealId: null,
};

const makeInput = (
    ctx: EventReportContext,
    planTaskId: number | null = 900,
): SideFlowJobBuildInput => ({
    ctx,
    deals: DEALS,
    planTaskId,
    questionnaire: null,
    socketId: 'socket-1',
});

/** Отчёт по ЗПР-задаче + план следующего ЗПР — оба kind'а сразу. */
const zprReportAndPlanCtx = () =>
    makeCtx({
        currentTask: { eventType: 'hot', name: 'ООО Ромашка' },
        report: {
            resultStatus: 'result',
            description: 'дозвонились',
            workStatus: { current: { code: 'inJob' } },
        },
        plan: {
            isPlanned: true,
            isActive: true,
            type: { current: { code: 'hot' } },
            name: 'Решение',
            deadline: '02.09.2026 10:00:00',
            responsibility: { ID: 12 },
            createdBy: { ID: 34 },
            contact: { ID: 77 },
        },
    });

describe('buildZprFlowJobs', () => {
    it('отчёт по ЗПР + план ЗПР дают два джоба в порядке report → plan', () => {
        const jobs = buildZprFlowJobs(makeInput(zprReportAndPlanCtx()));

        expect(jobs.map(job => job.kind)).toEqual(['report', 'plan']);
    });

    it('перенос даёт ОДИН джоб report с isMove — второй открытый элемент не заводится', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'hot' },
            // Не результат и не финал, план не выключен — это перенос.
            report: {
                resultStatus: 'noresult',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'hot' } },
            },
        });

        const jobs = buildZprFlowJobs(makeInput(ctx));

        expect(jobs).toHaveLength(1);
        expect(jobs[0].kind).toBe('report');
        expect(jobs[0].isMove).toBe(true);
    });

    it('перенос план-only (отчёт не по ЗПР) двигает элемент по плану', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'warm' },
            report: {
                resultStatus: 'noresult',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'hot' } },
            },
        });

        const jobs = buildZprFlowJobs(makeInput(ctx));

        expect(jobs.map(job => job.kind)).toEqual(['report']);
        expect(jobs[0].isMove).toBe(true);
    });

    it('событие не «Решение» — очередь не трогаем', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'warm' },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'warm' } },
            },
        });

        expect(buildZprFlowJobs(makeInput(ctx))).toEqual([]);
    });

    it('план-задача уезжает в ОБА джоба — плановый элемент привяжется сразу', () => {
        const jobs = buildZprFlowJobs(makeInput(zprReportAndPlanCtx(), 900));

        expect(jobs.map(job => job.planTaskId)).toEqual([900, 900]);
        // Закрываемая задача при этом остаётся отдельным полем.
        expect(jobs.map(job => job.taskId)).toEqual([555, 555]);
    });

    it('плана в отчёте не было — planTaskId едет как null, а не теряется', () => {
        const jobs = buildZprFlowJobs(makeInput(zprReportAndPlanCtx(), null));

        expect(jobs[0].planTaskId).toBeNull();
    });

    it('плановая дата покупки со сделки уезжает снимком в оба джоба', () => {
        const ctx = makeCtx(
            {
                currentTask: { eventType: 'hot', name: 'ООО Ромашка' },
                report: {
                    resultStatus: 'result',
                    workStatus: { current: { code: 'inJob' } },
                },
                plan: {
                    isPlanned: true,
                    isActive: true,
                    type: { current: { code: 'hot' } },
                    name: 'Решение',
                    deadline: '02.09.2026 10:00:00',
                    responsibility: { ID: 12 },
                },
            },
            {
                currentBaseDeal: {
                    ID: '101',
                    UF_DEAL_PROGNOZ: '01.10.2026',
                },
            },
        );
        // Портал этого кейса знает поле op_sale_date_prognoz на сделке —
        // фикстурный makePortal его не знает, дополняем слепок точечно.
        Object.assign(ctx.portal as unknown as Record<string, unknown>, {
            getEntityFieldByCode: (entity: string, code: string) =>
                entity === 'deal' && code === 'op_sale_date_prognoz'
                    ? { bitrixId: 'UF_DEAL_PROGNOZ' }
                    : undefined,
            getFieldBitrixId: (field: { bitrixId: string }) => field.bitrixId,
        });

        const jobs = buildZprFlowJobs(makeInput(ctx));

        expect(jobs.map(job => job.survey)).toEqual([
            { ZPR_SALE_DATE_PROGNOZ: '01.10.2026' },
            { ZPR_SALE_DATE_PROGNOZ: '01.10.2026' },
        ]);
    });

    it('отказ (в т.ч. «не ЦА») закрывает звонок своей стадией', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'hot' },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'fail' } },
            },
            leadSync: { notCaTypeCode: 'not_ca' },
            plan: { isPlanned: false, isActive: false },
        });

        const jobs = buildZprFlowJobs(makeInput(ctx));

        expect(jobs).toHaveLength(1);
        expect(jobs[0].isFail).toBe(true);
    });
});

describe('buildPresentationFlowJobs', () => {
    it('проведённая презентация + план следующей дают report и plan', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'presentation' },
            presentation: { isPresentationDone: true },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'presentation' } },
            },
        });

        const jobs = buildPresentationFlowJobs(makeInput(ctx));

        expect(jobs.map(job => job.kind)).toEqual(['report', 'plan']);
    });

    it('перенос презентации не создаёт план-джоб — иначе утёк бы второй элемент', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'presentation' },
            report: {
                resultStatus: 'noresult',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'presentation' } },
            },
        });

        const jobs = buildPresentationFlowJobs(makeInput(ctx));

        expect(jobs.map(job => job.kind)).toEqual(['report']);
        expect(jobs[0].outcome).toBe('expired');
    });

    it('отчёт не про презентацию — очередь не трогаем', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'hot' },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'hot' } },
            },
        });

        expect(buildPresentationFlowJobs(makeInput(ctx))).toEqual([]);
    });

    /*
     * Отметку «Презентация проведена» сняли: фронт шлёт отчёт звонком с
     * isPresentationCanceled. Элемент закрывается «не состоялась» — тем же
     * исходом, что и сделка презентации (garantservisvoronezh, 129003).
     */
    it('отменённая презентация закрывает элемент исходом «не состоялась»', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'warm', isPresentationCanceled: true },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
            },
        });

        const jobs = buildPresentationFlowJobs(makeInput(ctx));

        expect(jobs.map(job => job.kind)).toEqual(['report']);
        expect(jobs[0].outcome).toBe('noresult');
        expect(jobs[0].isCanceled).toBe(true);
    });

    describe('отказ по клиенту закрывает его открытые презентации', () => {
        const failReport = {
            resultStatus: 'result',
            workStatus: { current: { code: 'fail' } },
        };

        it('кнопка «Отказ» в шапке (отчёт без задачи) — один close-джоб', () => {
            const ctx = makeCtx(
                { currentTask: null, report: failReport },
                { currentTask: null },
            );

            const jobs = buildPresentationFlowJobs(makeInput(ctx));

            expect(jobs.map(job => job.kind)).toEqual(['close']);
            expect(jobs[0].baseDealId).toBe(101);
            expect(jobs[0].outcome).toBe('noresult');
            // Ответы анкеты — отчёту и плану, закрытию их писать некуда.
            expect(jobs[0].answers).toBeUndefined();
        });

        it('отказ по задаче-презентации — сначала report, затем close', () => {
            const ctx = makeCtx({
                currentTask: { eventType: 'presentation' },
                report: failReport,
            });

            const jobs = buildPresentationFlowJobs(makeInput(ctx));

            expect(jobs.map(job => job.kind)).toEqual(['report', 'close']);
            expect(jobs[0].outcome).toBe('fail');
        });

        it('без основной сделки закрывать нечего — джоба нет', () => {
            const ctx = makeCtx(
                { currentTask: null, report: failReport },
                { currentTask: null, currentBaseDeal: null },
            );

            expect(buildPresentationFlowJobs(makeInput(ctx))).toEqual([]);
        });

        it('работа продолжается — закрытия нет', () => {
            const ctx = makeCtx({
                currentTask: { eventType: 'warm' },
                report: {
                    resultStatus: 'result',
                    workStatus: { current: { code: 'inJob' } },
                },
            });

            expect(buildPresentationFlowJobs(makeInput(ctx))).toEqual([]);
        });
    });

    /*
     * Снимок анкеты для элемента смарта: ответы приезжают В PAYLOAD отчёта
     * и попадают в джоб даже тогда, когда сущностей читать нечего (лида в
     * этом контексте нет вовсе, а поля портала фейк не отдаёт). Ровно этим
     * новый путь закрывает ловушку «анкету отправили после отчёта».
     */
    it('анкета из payload доезжает до снимка смарта', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'presentation' },
            presentation: {
                isPresentationDone: true,
                survey: {
                    xvost: 'Дожать через неделю',
                    fiveK: { op_5k_client: 'Хочет замену' },
                    talk: { op_xvost_desire: 'Слушали внимательно' },
                },
            },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
            },
        });

        const jobs = buildPresentationFlowJobs(makeInput(ctx));

        expect(jobs.map(job => job.kind)).toEqual(['report']);
        expect(jobs[0].survey).toEqual({
            PRES_XVOST: 'Дожать через неделю',
            // Сводку «Пять К» фрейм не прислал — поток собирает её из
            // ответов «5К» (02.12.2026), иначе элемент унёс бы пустую
            // сводку при заполненных блоках. Присланная сводка «Хвоста»
            // при этом остаётся как есть.
            PRES_5K_SUMMARY: 'КЛИЕНТ: Хочет замену',
            PRES_5K_CLIENT: 'Хочет замену',
            PRES_XVOST_DESIRE: 'Слушали внимательно',
        });
    });

    /*
     * Спонтанная презентация: отчёт пришёл по ЧУЖОЙ задаче, и `resultStatus`
     * там про неё, а не про презентацию. Общий вывод исхода давал `noresult`,
     * и элемент смарта рождался сразу в «Не состоялась» — при том, что
     * pres-сделка того же отчёта вставала в «Проведена» (ветка 3
     * SalesPresentationDealService создаёт её с `eventAction: done` жёстко).
     * Именно это расхождение ловили на портале garantservisvoronezh.
     */
    describe('исход спонтанной презентации = done (зеркало pres-сделки)', () => {
        const spontaneousCtx = (report: Record<string, unknown>) =>
            makeCtx({
                // Задача НЕ презентационная — отсюда и берётся «спонтанность».
                currentTask: { eventType: 'hot' },
                presentation: { isPresentationDone: true },
                report,
            });

        it.each([
            ['resultStatus=new', { resultStatus: 'new' }],
            ['resultStatus=noresult', { resultStatus: 'noresult' }],
            ['меню результата не открывали', {}],
        ])('%s → done, а не noresult', (_case, report) => {
            const ctx = spontaneousCtx({
                ...report,
                workStatus: { current: { code: 'inJob' } },
            });

            const jobs = buildPresentationFlowJobs(makeInput(ctx));

            expect(ctx.isUnplannedPresentation).toBe(true);
            expect(jobs.map(job => job.kind)).toEqual(['report']);
            expect(jobs[0].outcome).toBe('done');
            expect(jobs[0].isSpontaneous).toBe(true);
        });

        /*
         * Отказ по чужой задаче не отменяет ФАКТА проведённой презентации:
         * элемент фиксирует «презентация была», а отказ живёт на базовой
         * сделке. Ровно так же ведёт себя unplanned pres-сделка.
         */
        it('отказ в отчёте не уводит элемент в fail', () => {
            const ctx = spontaneousCtx({
                resultStatus: 'result',
                workStatus: { current: { code: 'fail' } },
            });

            const jobs = buildPresentationFlowJobs(makeInput(ctx));

            expect(jobs[0].outcome).toBe('done');
        });

        /*
         * Обратная сторона: НЕспонтанный отчёт (по презентационной задаче,
         * с живой pres-сделкой) исход по-прежнему выводит из флагов —
         * иначе сорванная презентация закрывалась бы как проведённая.
         */
        it('отчёт по своей презентации исход по-прежнему выводит из флагов', () => {
            const ctx = makeCtx(
                {
                    currentTask: { eventType: 'presentation' },
                    report: {
                        resultStatus: 'new',
                        workStatus: { current: { code: 'inJob' } },
                    },
                },
                { currentPresDeal: { ID: '25485' } },
            );

            const jobs = buildPresentationFlowJobs(makeInput(ctx));

            expect(ctx.isUnplannedPresentation).toBe(false);
            expect(jobs[0].outcome).toBe('noresult');
        });
    });

    it('план-задача уезжает и в презентационный джоб', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'warm' },
            report: {
                resultStatus: 'result',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'presentation' } },
            },
        });

        const jobs = buildPresentationFlowJobs(makeInput(ctx, 901));

        expect(jobs.map(job => job.kind)).toEqual(['plan']);
        expect(jobs[0].planTaskId).toBe(901);
    });
});

describe('общая база полей сайд-джобов', () => {
    /**
     * База собирается ОДНИМ кодом на оба потока: раньше это были две копии,
     * и правка одной из них молча расходилась со второй.
     */
    it('совпадает у ЗПР и презентаций поле в поле', () => {
        const ctx = makeCtx({
            currentTask: { eventType: 'presentation' },
            presentation: { isPresentationDone: true },
            report: {
                resultStatus: 'result',
                description: 'провели',
                workStatus: { current: { code: 'inJob' } },
            },
            plan: {
                isPlanned: true,
                isActive: true,
                type: { current: { code: 'hot' } },
                name: 'Решение',
                deadline: '02.09.2026 10:00:00',
                responsibility: { ID: 12 },
                contact: { ID: 77 },
            },
        });
        const input = makeInput(ctx, 900);

        const zpr = buildZprFlowJobs(input)[0];
        const presentation = buildPresentationFlowJobs(input)[0];

        const base = {
            domain: 'test.bitrix24.ru',
            operationId: 'op-1',
            socketId: 'socket-1',
            baseDealId: 101,
            presDealId: null,
            companyId: 7,
            leadId: null,
            contactId: 77,
            responsibleId: 12,
            taskId: 555,
            planTaskId: 900,
            planDeadline: '02.09.2026 10:00:00',
            planName: 'Решение',
            planComment: 'провели',
            reportComment: 'провели',
            isResult: true,
        };

        expect(zpr).toMatchObject(base);
        expect(presentation).toMatchObject(base);
    });
});

describe('sideJobId', () => {
    it('склеивает детерминированный id из operationId, потока и kind', () => {
        expect(sideJobId('op-1', 'zpr', 'plan')).toBe('op-1:zpr:plan');
    });

    it('без operationId (легаси-клиент) id не выдаёт — поведение прежнее', () => {
        expect(sideJobId(undefined, 'pres', 'report')).toBeUndefined();
    });
});

describe('resolveKpiRowRefs / parseCreatedDealId', () => {
    const CHUNK = (result: Record<string, unknown>) => ({ result }) as never;

    it('строки раскладываются по назначению, id берётся из ответа батча', () => {
        const refs = resolveKpiRowRefs(
            [
                {
                    scenario: 'report',
                    iblockId: 21,
                    crmFieldId: 'PROPERTY_77',
                    cmd: 'add_list_item_kpi_1_a',
                },
                {
                    scenario: 'plan',
                    iblockId: 22,
                    crmFieldId: 'PROPERTY_88',
                    cmd: 'add_list_item_history_1_a',
                },
                // Пара unplanned-презентации: план-половина — в план-строки.
                {
                    scenario: 'unplanned_presentation_plan',
                    iblockId: 21,
                    crmFieldId: 'PROPERTY_77',
                    cmd: 'add_list_item_kpi_1_b',
                },
                // «Состоялась» — отчётная строка.
                {
                    scenario: 'presentation_done',
                    iblockId: 21,
                    crmFieldId: 'PROPERTY_77',
                    cmd: 'add_list_item_kpi_1_c',
                },
            ],
            [
                CHUNK({
                    add_list_item_kpi_1_a: 900,
                    add_list_item_history_1_a: '901',
                    add_list_item_kpi_1_b: 902,
                    add_list_item_kpi_1_c: 903,
                }),
            ],
        );

        expect(refs.report.map(row => row.elementId)).toEqual([900, 903]);
        expect(refs.plan.map(row => row.elementId)).toEqual([901, 902]);
    });

    it('строки без crm-поля, с чужим сценарием и без ответа — выпадают молча', () => {
        const refs = resolveKpiRowRefs(
            [
                {
                    scenario: 'report',
                    iblockId: 21,
                    crmFieldId: null,
                    cmd: 'a',
                },
                { scenario: 'final', iblockId: 21, crmFieldId: 'P', cmd: 'b' },
                {
                    scenario: 'report',
                    iblockId: 21,
                    crmFieldId: 'P',
                    cmd: 'нет_в_ответе',
                },
            ],
            [CHUNK({ a: 1, b: 2 })],
        );

        expect(refs.report).toEqual([]);
        expect(refs.plan).toEqual([]);
    });

    it('parseCreatedDealId: crm.deal.add отдаёт голое число либо строку', () => {
        expect(parseCreatedDealId(25400)).toBe(25400);
        expect(parseCreatedDealId('25400')).toBe(25400);
        expect(parseCreatedDealId(undefined)).toBeNull();
        expect(parseCreatedDealId('мусор')).toBeNull();
        expect(parseCreatedDealId(0)).toBeNull();
    });
});
