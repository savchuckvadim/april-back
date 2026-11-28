import { Logger } from '@nestjs/common';
import {
    callArgs,
    conversationRows,
    makeResolution,
} from '../conversation/__tests__/conversation-analysis.fixture';
import {
    makeDeps,
    makeJob,
    PAYLOAD,
    RESULT,
} from './call-report.processor.conversation.fixture';

/**
 * Процессор при склейке записей: ранняя запись не разбирается (ни карточки,
 * ни глубокого разбора, ни отметки «не разобрано»), главная — разбирается по
 * склеенной расшифровке и записывается через сервис склейки; пока
 * конвейер не вернул разговор — всё как раньше, к сервису склейки ни одного
 * обращения.
 */

describe('CallReportProcessor.handleAnalyze: склейка записей', () => {
    let log: jest.SpyInstance;
    beforeEach(() => {
        log = jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    describe('конвейер не вернул разговор (режим выключен, одиночная запись)', () => {
        it('разбор пишется обычным приёмом с тремя аргументами; сервис склейки не трогается', async () => {
            const {
                processor,
                analysisIntake,
                conversationAnalysis,
                focusAnalysis,
            } = makeDeps();

            await processor.handleAnalyze(makeJob(PAYLOAD));

            expect(analysisIntake.intake).toHaveBeenCalledTimes(1);
            expect(analysisIntake.intake).toHaveBeenCalledWith(
                '42',
                'call-report-analyzer',
                expect.objectContaining({ callType: 'cold' }),
            );
            expect(callArgs(analysisIntake.intake)).toHaveLength(3);
            expect(conversationAnalysis.writeMain).not.toHaveBeenCalled();
            expect(conversationAnalysis.route).not.toHaveBeenCalled();
            // Текст в фокус-разбор — как раньше: текст записи.
            expect(callArgs(focusAnalysis.runWithOutcome)[1]).toBe(
                'алло, здравствуйте',
            );
        });
    });

    describe('ранняя запись разговора', () => {
        const early = () => {
            const deps = makeDeps();
            deps.pipeline.executeAnalyze.mockResolvedValue({
                ...RESULT,
                callType: null,
                conversationRecord: { mainTranscriptionId: '43' },
            });

            return deps;
        };

        it('ни карточки, ни глубокого разбора, ни проверки регламента, ни отметки «не разобрано»', async () => {
            const {
                processor,
                baseItem,
                focusAnalysis,
                analysisIntake,
                complianceReview,
                repairStore,
                alerts,
            } = early();

            await expect(
                processor.handleAnalyze(makeJob(PAYLOAD)),
            ).resolves.toBeUndefined();

            expect(baseItem.createBaseItem).not.toHaveBeenCalled();
            expect(focusAnalysis.runWithOutcome).not.toHaveBeenCalled();
            expect(analysisIntake.intake).not.toHaveBeenCalled();
            expect(complianceReview.run).not.toHaveBeenCalled();
            expect(repairStore.markFailed).not.toHaveBeenCalled();
            expect(alerts.notifyIfNeeded).not.toHaveBeenCalled();
        });

        it('одна строка в журнал: запись N — часть разговора, разбор у записи M', async () => {
            const { processor } = early();

            await processor.handleAnalyze(makeJob(PAYLOAD));

            expect(log).toHaveBeenCalledWith(
                'Запись 42 — часть разговора, разбор у записи 43',
            );
        });
    });

    describe('главная запись разговора', () => {
        const main = () => {
            const deps = makeDeps();
            const resolution = makeResolution(conversationRows(2));
            deps.pipeline.executeAnalyze.mockResolvedValue({
                ...RESULT,
                conversation: resolution,
            });

            return { ...deps, resolution };
        };

        it('фокус-разбор получает склеенную расшифровку разговора', async () => {
            const { processor, focusAnalysis, resolution } = main();

            await processor.handleAnalyze(makeJob(PAYLOAD));

            expect(callArgs(focusAnalysis.runWithOutcome)[1]).toBe(
                resolution.source.transcript,
            );
        });

        it('разбор записывается через сервис склейки, обычный приём не зовётся', async () => {
            const {
                processor,
                analysisIntake,
                conversationAnalysis,
                resolution,
                analysis,
            } = main();

            await processor.handleAnalyze(makeJob(PAYLOAD));

            expect(conversationAnalysis.writeMain).toHaveBeenCalledWith(
                '42',
                'call-report-analyzer',
                analysis,
                resolution,
            );
            expect(analysisIntake.intake).not.toHaveBeenCalled();
        });

        it('тревога РОПу получает карточку, записанную сервисом склейки', async () => {
            const { processor, alerts } = main();

            await processor.handleAnalyze(makeJob(PAYLOAD));

            expect(callArgs(alerts.notifyIfNeeded)[3]).toBe(888);
        });

        it('базовая карточка и проверка регламента идут как у обычной записи', async () => {
            const { processor, baseItem, complianceReview } = main();

            await processor.handleAnalyze(makeJob(PAYLOAD));

            expect(baseItem.createBaseItem).toHaveBeenCalledWith('42', 'cold');
            expect(complianceReview.run).toHaveBeenCalledTimes(1);
        });

        it('сервиса склейки в процессоре нет — разбор пишется обычным приёмом', async () => {
            const deps = makeDeps(false);
            deps.pipeline.executeAnalyze.mockResolvedValue({
                ...RESULT,
                conversation: makeResolution(conversationRows(2)),
            });

            await deps.processor.handleAnalyze(makeJob(PAYLOAD));

            expect(deps.analysisIntake.intake).toHaveBeenCalledTimes(1);
        });

        it('фокус не собрался (модель не ответила): отметка «не разобрано» главной записи, запись через склейку не идёт', async () => {
            const deps = main();
            deps.focusAnalysis.runWithOutcome.mockResolvedValue({
                analysis: null,
                providerFailure: true,
            });

            await deps.processor.handleAnalyze(makeJob(PAYLOAD));

            expect(deps.repairStore.markFailed).toHaveBeenCalledTimes(1);
            expect(deps.conversationAnalysis.writeMain).not.toHaveBeenCalled();
        });
    });
});
