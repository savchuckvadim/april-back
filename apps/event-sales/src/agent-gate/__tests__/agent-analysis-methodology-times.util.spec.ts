import type { Logger } from '@nestjs/common';
import {
    renderTranscriptWithTimecodes,
    stitchConversation,
    type TranscriptSegment,
} from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import type { AgentCheckpointResultDto } from '../dto/agent-analysis-request/agent-methodology.dto';
import { placeMethodologyTimes } from '../services/agent-analysis-methodology-times.util';
import { prepareAgentAnalysis } from '../services/agent-analysis-prepare.util';

const segment = (
    startSec: number,
    endSec: number,
    text: string,
): TranscriptSegment => ({ startSec, endSec, speaker: 'unknown', text });

/** Звонок на 725 секунд: реплики у меток [05:41] и [11:33]. */
const SEGMENTS: TranscriptSegment[] = [
    segment(3.1, 8.4, 'Добрый день, компания Гарант, меня зовут Ирина.'),
    segment(341.2, 347.9, 'Итак, вам важны практика и формы документов.'),
    segment(693.4, 700.2, 'Тогда созвонимся в четверг в одиннадцать.'),
];

const checkpoint = (
    patch: Partial<AgentCheckpointResultDto>,
): AgentCheckpointResultDto => ({
    code: 'pres.needs_confirmed',
    title: 'Резюмировал потребности',
    status: 'done',
    mandatory: true,
    source: 'model',
    quote: null,
    startSec: null,
    endSec: null,
    ...patch,
});

/** Разбор с итогом методики: модельные пункты с секундами модели и правило. */
const analysis = (
    checkpoints: AgentCheckpointResultDto[],
): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        summary: 'итог',
        methodology: {
            code: 'polyansky',
            version: '1.0.0',
            title: 'Полянский',
            checkpoints,
            checkpointsDone: 1,
            checkpointsTotal: 2,
            spirals: null,
            spiralsFull: null,
            spiralsMinFull: null,
        },
    }) as AgentCallAnalysisDto;

const RULE = checkpoint({ code: 'pres.dialogue', source: 'rule' });

function makeLogger() {
    const log = jest.fn<void, [string]>();
    const warn = jest.fn<void, [string]>();
    return { logger: { log, warn } as unknown as Logger, log };
}

/**
 * Приём разбора ставит время пунктов методики по цитате в тех же репликах,
 * что видела модель; секунды модели отбрасываются.
 */
describe('время пунктов методики при приёме разбора', () => {
    it('подготовка разбора: секунды модели заменены временем цитаты, правило не тронуто', () => {
        const { logger, log } = makeLogger();
        const prepared = prepareAgentAnalysis(
            '7',
            'call-report-analyzer',
            analysis([
                checkpoint({
                    quote: 'Итак, вам важны практика и формы',
                    startSec: 5,
                    endSec: 6,
                }),
                checkpoint({
                    code: 'pres.next_step',
                    quote: 'созвонимся в четверг в одиннадцать',
                    startSec: 1133,
                    endSec: 1140,
                }),
                checkpoint({
                    code: 'pres.price',
                    status: 'missed',
                    quote: 'это для нас слишком дорого',
                    startSec: 120,
                    endSec: 130,
                }),
                checkpoint({ code: 'pres.desire', startSec: 42, endSec: 47 }),
                RULE,
            ]),
            725,
            logger,
            SEGMENTS,
        );

        const times = (prepared.methodology?.checkpoints ?? []).map(item => [
            item.code,
            item.startSec,
            item.endSec,
        ]);
        expect(times).toEqual([
            ['pres.needs_confirmed', 341, 348],
            ['pres.next_step', 693, 700],
            ['pres.price', null, null],
            ['pres.desire', null, null],
            ['pres.dialogue', null, null],
        ]);
        expect(prepared.methodology?.checkpoints[4]).toEqual(RULE);
        expect(log).toHaveBeenCalledWith(
            'Пункты методики (transcription 7): время по цитате 2, цитата не нашлась 1, без цитаты 1',
        );
    });

    it('разговор из нескольких записей — время на общей оси, как у метки в склейке', () => {
        const stitched = stitchConversation([
            {
                transcriptionId: 1,
                activityId: '10',
                startedAt: null,
                durationSec: 60,
                segments: [segment(2, 7, 'Алло, вас плохо слышно.')],
                text: '',
            },
            {
                transcriptionId: 2,
                activityId: '11',
                startedAt: null,
                durationSec: 120,
                segments: [
                    segment(4, 9, 'Перезваниваю, связь оборвалась.'),
                    segment(
                        30,
                        36,
                        'Итак, вам важны практика и формы документов.',
                    ),
                ],
                text: '',
            },
        ]);
        const { logger } = makeLogger();

        const placed = placeMethodologyTimes(
            '2',
            analysis([
                checkpoint({
                    quote: 'вам важны практика и формы',
                    startSec: 30,
                }),
            ]),
            stitched.segments,
            logger,
        );

        // Вторая запись начинается на 60-й секунде общей оси: модель видела
        // метку [01:30], страница разговора ждёт ту же секунду.
        expect(stitched.text).toContain('[01:30] Итак, вам важны практика');
        expect(placed.methodology?.checkpoints[0]).toMatchObject({
            startSec: 90,
            endSec: 96,
        });
    });

    it('расшифровка без времени — у пунктов модели времени нет', () => {
        const { logger, log } = makeLogger();

        const placed = placeMethodologyTimes(
            '3',
            analysis([
                checkpoint({
                    quote: 'Итак, вам важны практика',
                    startSec: 341,
                }),
            ]),
            null,
            logger,
        );

        expect(placed.methodology?.checkpoints[0]).toMatchObject({
            startSec: null,
            endSec: null,
        });
        expect(log).toHaveBeenCalledWith(
            'Пункты методики (transcription 3): время по цитате 0, цитата не нашлась 1, без цитаты 0 — расшифровка без времени',
        );
    });

    it('разбор без методики или только с правилами — тот же объект, журнал молчит', () => {
        const { logger, log } = makeLogger();
        const bare = { callType: 'cold' } as AgentCallAnalysisDto;
        const rulesOnly = analysis([RULE]);

        expect(placeMethodologyTimes('4', bare, SEGMENTS, logger)).toBe(bare);
        expect(placeMethodologyTimes('4', rulesOnly, SEGMENTS, logger)).toBe(
            rulesOnly,
        );
        expect(log).not.toHaveBeenCalled();
    });

    it('модель видела ту же расшифровку: метка реплики совпадает с временем пункта', () => {
        const { logger } = makeLogger();

        const placed = placeMethodologyTimes(
            '5',
            analysis([
                checkpoint({ quote: 'созвонимся в четверг', startSec: 1133 }),
            ]),
            SEGMENTS,
            logger,
        );

        expect(renderTranscriptWithTimecodes(SEGMENTS)).toContain(
            '[11:33] Тогда созвонимся в четверг',
        );
        expect(placed.methodology?.checkpoints[0]?.startSec).toBe(693);
    });
});

/**
 * Режим групп методики (01.12.2026): склеенный итог несёт вид пункта, чьи
 * слова и непроверенные группы — время ставится так же, по цитате, а новые
 * поля проходят приём нетронутыми.
 */
describe('время пунктов методики: склеенный итог режима групп', () => {
    it('ошибка и слова клиента — время по цитате, вид и чьи слова сохранены, непроверенные группы на месте', () => {
        const { logger } = makeLogger();
        const dto = analysis([
            checkpoint({
                code: 'pres.client_wants',
                quote: 'созвонимся в четверг',
                startSec: 1133,
                subject: 'client',
            }),
            checkpoint({
                code: 'pres.demo_swap',
                quote: 'вам важны практика и формы',
                kind: 'error',
            }),
            checkpoint({
                code: 'pres.step',
                status: 'not_applicable',
                kind: 'error',
            }),
        ]);
        if (dto.methodology) dto.methodology.groupsUnchecked = ['demo'];

        const placed = placeMethodologyTimes('9', dto, SEGMENTS, logger);

        expect(
            placed.methodology?.checkpoints.map(item => [
                item.code,
                item.kind,
                item.subject,
                item.startSec,
            ]),
        ).toEqual([
            ['pres.client_wants', undefined, 'client', 693],
            ['pres.demo_swap', 'error', undefined, 341],
            ['pres.step', 'error', undefined, null],
        ]);
        expect(placed.methodology?.groupsUnchecked).toEqual(['demo']);
    });
});
