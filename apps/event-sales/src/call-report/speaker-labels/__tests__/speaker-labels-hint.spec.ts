import { Logger } from '@nestjs/common';
import { CALL_SPEAKER_LABELS_HINT_RULES } from '../../contracts/call-speaker-labels-hint.contract';
import { CALL_SPEAKER_LABELS_PROMPT } from '../../contracts/call-speaker-labels.contract';
import {
    fakeGateway,
    type ModelHandler,
} from '../../conversation/__tests__/conversation-model.fixture';
import { SPEAKER_LABEL_UNIT_MAX_CHARS } from '../speaker-labels.const';
import { DEFAULT_SPEAKER_LABELS_BUDGET } from '../speaker-labels-limits.util';
import {
    preparedRowOf,
    type SpeakerLabelsMode,
} from '../speaker-labels-row.util';
import { runSpeakerLabelsPass } from '../speaker-labels.pass';
import { SpeakerLabelsService } from '../speaker-labels.service';
import {
    alternatingLabels,
    DOMAIN,
    LABELS_OFF,
    LABELS_ON,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from './speaker-labels.fixture';

/**
 * Подсказка «кто в разговоре» в проходе и в сервисе: имя менеджера
 * спрашивается, только когда разметка идёт к модели; попадает в каждый
 * запрос (и в каждое окно длинной расшифровки) и больше никуда — ни в
 * журнал, ни в сохранённые подписи. Без имени — задание без подсказки.
 */

const NAME = 'Яна Петрова';
const HINTED_PROMPT = `${CALL_SPEAKER_LABELS_PROMPT}\n\n${CALL_SPEAKER_LABELS_HINT_RULES}`;
const HINT_BLOCK =
    'КТО В РАЗГОВОРЕ (по данным CRM, подсказка):\n- менеджер: «Яна Петрова»';

describe('runSpeakerLabelsPass: подсказка', () => {
    const passInput = (
        segments = unlabelledSegments(4),
        hintOf?: () => Promise<{ managerName: string | null } | null>,
    ) => ({
        domain: DOMAIN,
        segments,
        ownOrgNames: [],
        model: undefined,
        ...(hintOf ? { hintOf } : {}),
    });

    it('длинная расшифровка: подсказка и её правила — в каждом окне, имя спрошено один раз', async () => {
        const model = fakeGateway(alternatingLabels);
        const hintOf = jest.fn().mockResolvedValue({ managerName: NAME });

        const pass = await runSpeakerLabelsPass(
            model.gateway as never,
            passInput(unlabelledSegments(151), hintOf),
        );

        expect(pass.ok).toBe(true);
        expect(model.calls).toHaveLength(2);
        for (const call of model.calls) {
            expect(call.system).toBe(HINTED_PROMPT);
            expect(call.user).toContain(HINT_BLOCK);
        }
        expect(hintOf).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['имени нет', () => Promise.resolve(null)],
        ['поставщик упал', () => Promise.reject(new Error('сбой'))],
        ['поставщика нет', undefined],
    ])(
        '%s — задание и вход без подсказки, разметка идёт',
        async (_t, hintOf) => {
            const model = fakeGateway(alternatingLabels);

            const pass = await runSpeakerLabelsPass(
                model.gateway as never,
                passInput(unlabelledSegments(4), hintOf),
            );

            expect(pass.ok).toBe(true);
            expect(model.calls[0].system).toBe(CALL_SPEAKER_LABELS_PROMPT);
            expect(model.calls[0].user).not.toContain('КТО В РАЗГОВОРЕ');
        },
    );

    it('к модели не идёт (окон больше запаса или нечего размечать) — имя не спрашивается', async () => {
        const hintOf = jest.fn().mockResolvedValue({ managerName: NAME });
        const long = {
            startSec: 0,
            endSec: 900,
            speaker: 'unknown' as const,
            text: 'а'.repeat(SPEAKER_LABEL_UNIT_MAX_CHARS + 1),
        };

        await runSpeakerLabelsPass(
            fakeGateway(alternatingLabels).gateway as never,
            passInput(unlabelledSegments(301), hintOf),
            { ...DEFAULT_SPEAKER_LABELS_BUDGET, maxWindows: 2 },
        );
        await runSpeakerLabelsPass(
            fakeGateway(alternatingLabels).gateway as never,
            passInput([long], hintOf),
        );

        expect(hintOf).not.toHaveBeenCalled();
    });
});

describe('SpeakerLabelsService: подсказка — имя менеджера строки', () => {
    let logged: jest.SpyInstance[];

    beforeEach(() => {
        logged = (['log', 'warn', 'error', 'debug'] as const).map(level =>
            jest.spyOn(Logger.prototype, level).mockImplementation(),
        );
    });
    afterEach(() => jest.restoreAllMocks());

    function makeService(
        handler: ModelHandler = alternatingLabels,
        name: string | null = NAME,
    ) {
        const model = fakeGateway(handler);
        const store = { saveSegments: jest.fn().mockResolvedValue(true) };
        const names = { managerNameOf: jest.fn().mockResolvedValue(name) };
        const service = new SpeakerLabelsService(
            model.gateway as never,
            store as never,
            names as never,
        );

        return { service, store, names, ...model };
    }

    /** Всё, что ушло в журнал (все уровни), одной строкой. */
    const journal = (): string =>
        JSON.stringify(
            logged.flatMap((spy): unknown[] => spy.mock.calls as unknown[]),
        );

    it('разметка идёт к модели: имя по сотруднику строки — во входе; в журнале и в сохранённом его нет', async () => {
        const { service, store, names, calls } = makeService();
        const row = rowWith(unlabelledSegments(4));

        const prepared = await service.prepareRow(
            row,
            DOMAIN,
            'persist',
            LABELS_ON,
        );

        expect(names.managerNameOf).toHaveBeenCalledWith(DOMAIN, '17');
        expect(calls[0].system).toBe(HINTED_PROMPT);
        expect(calls[0].user).toContain(HINT_BLOCK);
        expect(prepared.row.segments).toEqual(labelledSegments(4));
        expect(JSON.stringify(store.saveSegments.mock.calls)).not.toMatch(
            /Яна|Петрова/,
        );
        expect(JSON.stringify(prepared.row)).not.toMatch(/Яна|Петрова/);
        expect(journal()).not.toMatch(/Яна|Петрова/);
        expect(journal()).toContain('задание speaker-labels-v2');
    });

    it('проход не удался — в журнале причина без имени', async () => {
        const { service } = makeService(() => ({ labels: [] }));

        await service.prepareRow(
            rowWith(unlabelledSegments(2)),
            DOMAIN,
            'persist',
            LABELS_ON,
        );

        expect(journal()).toContain('не выполнена');
        expect(journal()).not.toMatch(/Яна|Петрова/);
    });

    it('имени нет — задание без подсказки, разметка как раньше', async () => {
        const { service, calls, store } = makeService(alternatingLabels, null);

        await service.prepareRow(
            rowWith(unlabelledSegments(2)),
            DOMAIN,
            'persist',
            LABELS_ON,
        );

        expect(calls[0].system).toBe(CALL_SPEAKER_LABELS_PROMPT);
        expect(calls[0].user).not.toContain('КТО В РАЗГОВОРЕ');
        expect(store.saveSegments).toHaveBeenCalledTimes(1);
    });

    it('источник имени не подключён — задание без подсказки', async () => {
        const model = fakeGateway(alternatingLabels);
        const service = new SpeakerLabelsService(
            model.gateway as never,
            { saveSegments: jest.fn().mockResolvedValue(true) } as never,
        );

        await service.prepareRow(
            rowWith(unlabelledSegments(2)),
            DOMAIN,
            'memory',
            LABELS_ON,
        );

        expect(model.calls[0].system).toBe(CALL_SPEAKER_LABELS_PROMPT);
    });

    describe('разметка к модели не идёт — источник имени не вызывается', () => {
        it.each<[string, SpeakerLabelsMode, typeof LABELS_ON | undefined]>([
            ['разметка выключена на портале', 'persist', LABELS_OFF],
            ['настройки не переданы', 'persist', undefined],
            ['режим stored', 'stored', LABELS_ON],
            ['режим none', 'none', LABELS_ON],
        ])('%s', async (_title, mode, settings) => {
            const { service, names, calls } = makeService();

            await service.prepareRow(
                rowWith(unlabelledSegments(2)),
                DOMAIN,
                mode,
                settings,
            );

            expect(names.managerNameOf).not.toHaveBeenCalled();
            expect(calls).toHaveLength(0);
        });

        it('подписи уже есть или сегментов нет', async () => {
            const { service, names } = makeService();

            await service.prepareRow(
                rowWith(labelledSegments(2)),
                DOMAIN,
                'persist',
                LABELS_ON,
            );
            await service.prepareRow(
                rowWith(null),
                DOMAIN,
                'memory',
                LABELS_ON,
            );

            expect(names.managerNameOf).not.toHaveBeenCalled();
        });
    });

    it('переразбор, догон и предпросмотр (preparedRowOf) — тот же сервис: вызов прежний, подсказка от сервиса', async () => {
        const { service, names, calls } = makeService();
        const prepareRow = jest.spyOn(service, 'prepareRow');
        const row = rowWith(unlabelledSegments(2));

        await preparedRowOf(service, row, 'memory', LABELS_ON);

        expect(prepareRow).toHaveBeenCalledWith(
            row,
            DOMAIN,
            'memory',
            LABELS_ON,
        );
        expect(names.managerNameOf).toHaveBeenCalledWith(DOMAIN, '17');
        expect(calls[0].user).toContain(HINT_BLOCK);
    });
});
