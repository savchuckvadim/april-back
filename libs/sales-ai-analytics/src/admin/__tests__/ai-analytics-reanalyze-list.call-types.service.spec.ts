import { reanalysisListRunKey } from '../../contracts/reanalysis-list.types';
import {
    AiAnalyticsReanalyzeListService,
    REANALYZE_LIST_MESSAGES,
} from '../services/ai-analytics-reanalyze-list.service';

/**
 * Типы звонков, заданные вручную, в админ-сервисе переразбора по списку:
 * доходят до нагрузки джобы картой «номер → код» (номера без ведущих
 * нулей), принятые возвращаются в ответе; без поля нагрузка прежняя; номер
 * не из списка — отказ без постановки. Ключ прогона от типов не зависит.
 */
const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const IDS = ['5369', '71902'];
const RUN_KEY = reanalysisListRunKey(IDS);

const makeService = () => {
    const dispatch = jest.fn().mockResolvedValue({ id: 'job-1' });
    const service = new AiAnalyticsReanalyzeListService(
        {} as never,
        { dispatch } as never,
    );
    const payload = (): unknown => (dispatch.mock.calls[0] as unknown[])[2];
    return { service, dispatch, payload };
};

describe('AiAnalyticsReanalyzeListService.run: callTypes', () => {
    it('карта «номер → код» в нагрузке джобы; в ответе — принятые типы; ключ прогона тот же', async () => {
        const { service, payload } = makeService();
        const result = await service.run({
            domain: DOMAIN,
            transcriptionIds: IDS,
            callTypes: [
                { transcriptionId: '05369', callType: 'cold' },
                { transcriptionId: '71902', callType: 'decision' },
            ],
        });

        expect(payload()).toEqual({
            domain: DOMAIN,
            transcriptionIds: IDS,
            quota: 300,
            dryRun: false,
            part: 1,
            callTypes: { '5369': 'cold', '71902': 'decision' },
        });
        expect(result).toMatchObject({
            dispatched: true,
            runKey: RUN_KEY,
            callTypes: [
                { transcriptionId: '5369', callType: 'cold' },
                { transcriptionId: '71902', callType: 'decision' },
            ],
        });
    });

    it('без поля или с пустым массивом — нагрузка прежняя, в ответе пустой массив', async () => {
        for (const callTypes of [undefined, []]) {
            const { service, payload } = makeService();
            const result = await service.run({
                domain: DOMAIN,
                transcriptionIds: IDS,
                ...(callTypes === undefined ? {} : { callTypes }),
            });
            expect(payload()).toEqual({
                domain: DOMAIN,
                transcriptionIds: IDS,
                quota: 300,
                dryRun: false,
                part: 1,
            });
            expect(result.callTypes).toEqual([]);
        }
    });

    it('номер не из списка — отказ без постановки', async () => {
        const { service, dispatch } = makeService();
        await expect(
            service.run({
                domain: DOMAIN,
                transcriptionIds: IDS,
                callTypes: [{ transcriptionId: '4444', callType: 'cold' }],
            }),
        ).resolves.toMatchObject({
            dispatched: false,
            jobId: null,
            reason: REANALYZE_LIST_MESSAGES.badCallTypes,
        });
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('подсказка статуса говорит про callTypes', () => {
        expect(REANALYZE_LIST_MESSAGES.hint).toContain('callTypes');
    });
});
