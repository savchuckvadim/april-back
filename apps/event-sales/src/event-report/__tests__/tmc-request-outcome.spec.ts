import { IPCategory } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    TMC_REQUEST_OUTCOME,
    tmcRequestStageId,
} from '../services/deal/tmc-request-outcome';

/** Стадии «ТМЦ Основной»: код + bitrixId, остальное для поиска не нужно. */
const category = (stages: [string, string][]): IPCategory =>
    ({
        stages: stages.map(([code, bitrixId]) => ({ code, bitrixId })),
    }) as unknown as IPCategory;

/** gsr: у «Презентация назначена» и «Презентация проведена» один код. */
const GSR = category([
    ['sales_tmc_new', 'NEW'],
    ['sales_tmc_plan', 'PLAN'],
    ['sales_tmc_pending', 'PENDING'],
    ['sales_tmc_pres_in_progress', 'IN_PROGRESS'],
    ['sales_tmc_success', 'PRES_PLAN'],
    ['sales_tmc_success', 'WON'],
    ['sales_tmc_fail', 'LOSE'],
    ['sales_tmc_noresult', 'APOLOGY'],
]);

describe('tmcRequestStageId', () => {
    it('gsr: одинаковые коды двух стадий не путаются', () => {
        expect(tmcRequestStageId(GSR, TMC_REQUEST_OUTCOME.planned)).toBe(
            'PRES_PLAN',
        );
        expect(tmcRequestStageId(GSR, TMC_REQUEST_OUTCOME.held)).toBe('WON');
        expect(tmcRequestStageId(GSR, TMC_REQUEST_OUTCOME.notHeld)).toBe(
            'APOLOGY',
        );
    });

    it('портал с другими bitrixId — по коду стадии', () => {
        const custom = category([
            ['sales_tmc_pres_plan', 'UC_1'],
            ['sales_tmc_success', 'UC_2'],
            ['sales_tmc_noresult', 'UC_3'],
        ]);
        expect(tmcRequestStageId(custom, TMC_REQUEST_OUTCOME.planned)).toBe(
            'UC_1',
        );
        expect(tmcRequestStageId(custom, TMC_REQUEST_OUTCOME.held)).toBe(
            'UC_2',
        );
        expect(tmcRequestStageId(custom, TMC_REQUEST_OUTCOME.notHeld)).toBe(
            'UC_3',
        );
    });

    it('стадии нет — null, а не чужая стадия', () => {
        expect(
            tmcRequestStageId(
                category([['sales_tmc_new', 'NEW']]),
                TMC_REQUEST_OUTCOME.held,
            ),
        ).toBeNull();
        expect(
            tmcRequestStageId({} as IPCategory, TMC_REQUEST_OUTCOME.held),
        ).toBeNull();
    });
});
