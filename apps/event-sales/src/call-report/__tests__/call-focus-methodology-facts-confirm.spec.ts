import type {
    MethodologyCheckpoint,
    ResolvedMethodology,
    TranscriptSegment,
} from '@lib/call-lib';
import type { MethodologyCheckpointFacts } from '@lib/call-lib/call-report/methodology';
import type { AgentCallAnalysisDto } from '../../agent-gate/dto/agent-analysis-request.dto';
import { renderMethodologyCheckpointsComment } from '../../agent-gate/services/agent-analysis-methodology-render.util';
import { verifyMethodologyOfDto } from '../services/call-focus-methodology-verify.util';
import { applyMethodologyToDto } from '../services/call-focus-methodology.util';
import { readAnalysisTexts } from '../use-cases/analysis-preview-texts.util';
import {
    answering,
    checkpoint,
    done,
    makeDeps,
    methodologyOf,
} from './call-focus-methodology-verify.fixture';

/**
 * Снятие спора фактами разбора по всему пути (07.12.2026,
 * garantservisvoronezh): проверка цитат моделью → расчёт методики в dto →
 * лента сделки и тексты предпросмотра. Договорённость о показе собрана из
 * нескольких реплик: цитата пункт не доказывает (quote_not_proving), но
 * следующий шаг разбора — показ со временем, и пункт обычный «выполнен».
 */

const DEMO = 'cold.demo_set';
const AGREED = 'cold.client_agreed';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 6,
        speaker: 'manager',
        text: 'А может я вас в среду наберу, как раз таки доступ вам могу открыть, по ценам сориентировать?',
    },
    { startSec: 7, endSec: 8, speaker: 'client', text: 'Ну, давайте.' },
    {
        startSec: 9,
        endSec: 12,
        speaker: 'manager',
        text: 'Тогда в среду в первой половине дня наберу.',
    },
    {
        startSec: 13,
        endSec: 16,
        speaker: 'client',
        text: 'Вот лучше тогда там где-то набрать меня. С часу до двух.',
    },
];

const coldPoint = (
    code: string,
    over: Partial<MethodologyCheckpoint>,
): MethodologyCheckpoint => checkpoint(code, { types: ['cold'], ...over });

/** Шаг назначен, вид — показ, время названо. */
const DEMO_FACTS: MethodologyCheckpointFacts = {
    confirm: [
        { op: 'is', field: 'nextStepSet', value: true },
        { op: 'is', field: 'nextStepKind', value: 'presentation' },
        { op: 'is', field: 'nextStepHasWhen', value: true },
    ],
};

/** Шаг назначен, вид — показ. */
const AGREED_FACTS: MethodologyCheckpointFacts = {
    confirm: [
        { op: 'is', field: 'nextStepSet', value: true },
        { op: 'is', field: 'nextStepKind', value: 'presentation' },
    ],
};

const resolvedWith = (withFacts: boolean): ResolvedMethodology => {
    const base = methodologyOf({ quotes: true }, [
        coldPoint(DEMO, withFacts ? { facts: DEMO_FACTS } : {}),
        coldPoint(AGREED, {
            subject: 'client',
            ...(withFacts ? { facts: AGREED_FACTS } : {}),
        }),
    ]);
    return {
        ...base,
        methodology: { ...base.methodology, types: ['cold'] },
    };
};

const PASS = {
    checkpoints: [
        done(
            DEMO,
            'А может я вас в среду наберу, как раз таки доступ вам могу открыть, по ценам сориентировать?',
        ),
        done(AGREED, 'С часу до двух.'),
    ],
    spirals: null,
};

/** Свежий разбор: шаг — показ в среду в первой половине дня. */
const dtoOf = (): AgentCallAnalysisDto =>
    ({
        callType: 'cold',
        sections: [],
        nextStep: {
            set: true,
            kind: 'presentation',
            date: 'в среду',
            time: 'в первой половине дня',
        },
    }) as unknown as AgentCallAnalysisDto;

/** Проверка цитат (модель: обе не доказывают) и расчёт в dto. */
async function analyse(resolved: ResolvedMethodology, pass: unknown = PASS) {
    const dto = dtoOf();
    const verified = await verifyMethodologyOfDto(
        { dto, resolved, passResult: pass, segments: SEGMENTS },
        makeDeps(answering({ [DEMO]: false, [AGREED]: false })),
    );
    applyMethodologyToDto(dto, resolved, pass, null, verified.verification);
    return { verified, dto };
}

describe('факты снимают спор «цитата не доказывает пункт» по всему пути', () => {
    it('проверка цитат дала quote_not_proving по обоим пунктам (исходные данные)', async () => {
        const { verified } = await analyse(resolvedWith(true));
        expect(verified.verification?.disputes).toEqual({
            [DEMO]: ['quote_not_proving'],
            [AGREED]: ['quote_not_proving'],
        });
    });

    it('в итоге методики пункты «выполнен» без спора, спорных нет, «не проверено» нет', async () => {
        const { dto } = await analyse(resolvedWith(true));
        const methodology = dto.methodology;
        for (const point of methodology?.checkpoints ?? []) {
            expect(point.status).toBe('done');
            expect(point).not.toHaveProperty('disputed');
            expect(point).not.toHaveProperty('disputeReasons');
        }
        expect(methodology).toMatchObject({
            checkpointsDone: 2,
            checkpointsTotal: 2,
        });
        expect(methodology).not.toHaveProperty('checkpointsDisputed');
        expect(methodology).not.toHaveProperty('quotesUnchecked');
    });

    it('лента сделки и тексты предпросмотра — без «спорно»', async () => {
        const { dto } = await analyse(resolvedWith(true));
        const comment = renderMethodologyCheckpointsComment(dto) ?? '';
        expect(comment).toContain('пунктов выполнено 2 из 2[/b]');
        expect(comment).not.toContain('спорн');
        expect(comment).toContain(`✓ Пункт ${DEMO}`);
        const statuses =
            readAnalysisTexts(dto).methodology?.checkpoints.map(
                item => item.status,
            ) ?? [];
        expect(statuses).toHaveLength(2);
        expect(statuses.some(status => status.includes('спорно'))).toBe(false);
    });

    it('без поля facts — оба пункта «спорно: цитата не доказывает пункт»', async () => {
        const { dto } = await analyse(resolvedWith(false));
        expect(dto.methodology?.checkpointsDisputed).toBe(2);
        expect(renderMethodologyCheckpointsComment(dto)).toContain(
            `спорно: цитата не доказывает пункт — Пункт ${DEMO}`,
        );
    });

    it('выдуманная цитата клиента — спор «не найдена» факты не снимают', async () => {
        const invented = {
            ...PASS,
            checkpoints: [
                PASS.checkpoints[0],
                done(AGREED, 'Да, присылайте договор, сразу оплатим сегодня'),
            ],
        };
        const { dto } = await analyse(resolvedWith(true), invented);
        const agreed = dto.methodology?.checkpoints.find(
            point => point.code === AGREED,
        );
        expect(agreed).toMatchObject({
            disputed: true,
            disputeReasons: ['quote_not_found'],
        });
        expect(
            dto.methodology?.checkpoints.find(point => point.code === DEMO),
        ).not.toHaveProperty('disputed');
    });

    it('переразбор по тем же данным — тот же итог методики', async () => {
        const first = await analyse(resolvedWith(true));
        const second = await analyse(resolvedWith(true));
        expect(JSON.stringify(second.dto.methodology)).toBe(
            JSON.stringify(first.dto.methodology),
        );
        // Перерасчёт того же разбора (предпросмотр, перепроверка) поверх
        // уже посчитанного dto.
        applyMethodologyToDto(
            first.dto,
            resolvedWith(true),
            PASS,
            null,
            first.verified.verification,
        );
        expect(JSON.stringify(first.dto.methodology)).toBe(
            JSON.stringify(second.dto.methodology),
        );
    });
});
