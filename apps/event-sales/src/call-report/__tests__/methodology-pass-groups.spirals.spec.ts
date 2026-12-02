import {
    CORE_CAPS,
    evaluateMethodology,
    type Methodology,
    type MethodologyCheckpoint,
    type MethodologyPassRaw,
} from '@lib/call-lib';
import {
    buildMethodologyGroupRequests,
    mergeMethodologyGroupAnswers,
} from '../contracts/methodology-pass-groups.contract';
import { parseMethodologyPass } from '../contracts/methodology-pass.contract';

const checkpoint = (
    code: string,
    over: Partial<MethodologyCheckpoint> = {},
): MethodologyCheckpoint => ({
    code,
    title: code,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

/** Проверка в своей группе и правило «три полные спирали»; спирали считаются. */
const methodologyOf = (passMode: Methodology['passMode']): Methodology => ({
    code: 'spirals',
    title: 'Спирали',
    version: '1.0.0',
    types: ['presentation'],
    principles: [],
    ...(passMode ? { passMode } : {}),
    checkpoints: [
        checkpoint('pres.needs', { group: 'needs' }),
        checkpoint('pres.three_spirals', {
            evidence: 'fact',
            rule: [{ op: 'gte', field: 'spiralsFull', value: 3 }],
        }),
    ],
    caps: [],
    spirals: { enabled: true, minFull: 3, types: ['presentation'] },
});

/** Один и тот же ответ модели: потребность выяснена, спиралей нет (null). */
const NEEDS = {
    code: 'pres.needs',
    status: 'done',
    quote: 'Итак, вам важна практика',
    startSec: null,
    endSec: null,
};

const evaluate = (methodology: Methodology, pass: MethodologyPassRaw | null) =>
    evaluateMethodology({
        view: { callType: 'presentation', sections: [], score: 8 },
        methodology,
        pass,
        coreCaps: CORE_CAPS,
        norms: {},
    });

/**
 * `spirals: null` в ответе — «спирали не считались» в обоих режимах
 * (правка ревью 02.12.2026): итог одного запроса и склейки групп один и
 * тот же, правило на спиралях — «не применимо» и вне счёта.
 */
describe('режим групп и один запрос: spirals: null', () => {
    it('один и тот же ответ модели — одинаковый итог; правило «три спирали» не применимо', () => {
        const single = methodologyOf(undefined);
        const singlePass = parseMethodologyPass(
            { checkpoints: [NEEDS], spirals: null },
            ['pres.needs'],
        );

        const groups = methodologyOf('groups');
        const requests = buildMethodologyGroupRequests(groups, 'presentation');
        expect(requests.map(request => request.group)).toEqual([
            'needs',
            'spirals',
        ]);
        const groupsPass = mergeMethodologyGroupAnswers(
            ['pres.needs'],
            [
                {
                    request: requests[0],
                    result: { checkpoints: [NEEDS], spirals: null },
                },
                {
                    request: requests[1],
                    result: { checkpoints: [], spirals: null },
                },
            ],
        );

        expect(groupsPass).toEqual(singlePass);
        const singleOutcome = evaluate(single, singlePass);
        const groupsOutcome = evaluate(groups, groupsPass);
        expect(JSON.stringify(groupsOutcome)).toBe(
            JSON.stringify(singleOutcome),
        );
        const rule = groupsOutcome.methodology?.checkpoints.find(
            item => item.code === 'pres.three_spirals',
        );
        expect(rule?.status).toBe('not_applicable');
        expect(groupsOutcome.methodology).toMatchObject({
            checkpointsDone: 1,
            checkpointsTotal: 1,
            spirals: null,
            spiralsFull: null,
        });
    });
});
