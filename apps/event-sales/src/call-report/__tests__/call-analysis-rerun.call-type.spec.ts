import {
    CallAnalysisRerunService,
    callTypeOfAnalysis,
} from '../services/call-analysis-rerun.service';

/**
 * Тип задания повторного прогона: заданный вызывающим (тип вручную в
 * переразборе по списку) идёт в фокус-разбор вместо типа записи; не задан —
 * как раньше, по записи: ручной тип → классификатор → итоговый.
 */
const ROW = {
    id: 't-1',
    domain: 'gsr.bitrix24.ru',
    text: 'расшифровка',
    segments: null,
    durationSec: '600',
};

function makeService() {
    const focusAnalysis = {
        run: jest.fn().mockResolvedValue({ callType: 'cold', summary: 'итог' }),
    };
    const service = new CallAnalysisRerunService(
        { findPipelineById: jest.fn().mockResolvedValue(ROW) } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue('ПАСПОРТ'),
        } as never,
        { resolvePricing: jest.fn() } as never,
    );
    /** Тип задания, с которым позвали фокус-разбор. */
    const taskType = (): unknown =>
        (focusAnalysis.run.mock.calls[0] as unknown[])[2];
    return { service, taskType };
}

describe('CallAnalysisRerunService: тип задания', () => {
    it('заданный вызывающим тип уходит в фокус-разбор вместо типа записи', async () => {
        const { service, taskType } = makeService();
        await service.rerun({
            transcriptionId: 't-1',
            source: {
                manualCallType: 'decision',
                classifierCallType: 'presentation',
                callType: 'presentation',
            },
            callType: 'cold',
            model: null,
        });
        expect(taskType()).toBe('cold');
    });

    it('тип не задан — как раньше: тип из записи разбора', async () => {
        const { service, taskType } = makeService();
        await service.rerun({
            transcriptionId: 't-1',
            source: { classifierCallType: 'presentation', callType: 'cold' },
            model: null,
        });
        expect(taskType()).toBe('presentation');
    });

    it('тип не задан, в записи ручной тип — по ручному (правка человека переживает переразбор)', async () => {
        const { service, taskType } = makeService();
        await service.rerun({
            transcriptionId: 't-1',
            source: {
                manualCallType: 'cold',
                classifierCallType: 'presentation',
            },
            model: null,
        });
        expect(taskType()).toBe('cold');
    });
});

describe('callTypeOfAnalysis: ручной → классификатор → итоговый', () => {
    it('порядок чтения', () => {
        const full = {
            manualCallType: 'decision',
            classifierCallType: 'cold',
            callType: 'presentation',
        };
        expect(callTypeOfAnalysis(full)).toBe('decision');
        expect(callTypeOfAnalysis({ ...full, manualCallType: undefined })).toBe(
            'cold',
        );
        expect(callTypeOfAnalysis({ callType: 'presentation' })).toBe(
            'presentation',
        );
    });

    it('ручной тип не из набора (irrelevant, чужая строка) не действует', () => {
        for (const manualCallType of ['irrelevant', 'mystery', 7]) {
            expect(
                callTypeOfAnalysis({
                    manualCallType,
                    classifierCallType: 'cold',
                }),
            ).toBe('cold');
        }
    });
});
