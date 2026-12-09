import { CALL_REPORT_AGREED_STEP_CALL_TYPES } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { PORTAL_ANALYSIS_RULE_TITLES } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { ANALYSIS_RULE_SPECS } from '../analysis-rules/analysis-rules.registry';
import {
    analysisRulesTagForType,
    promptRulesFor,
    renderAnalysisRulesBlock,
    renderAnalysisRulesClassifyBlock,
} from '../analysis-rules/analysis-rules.util';
import {
    CALL_AGREED_STEP_BLOCK,
    CALL_AGREED_STEP_RULE_VERSION,
} from '../contracts/call-agreed-step.contract';
import { CALL_CHECKLIST_LOST_BLOCK } from '../contracts/call-checklist-connection-lost.contract';
import { CALL_COLD_DEMO_BLOCK } from '../contracts/call-cold-demo.contract';

/**
 * Правило разбора портала «итоги — только договорённость и предложение»
 * (agreed_step, 07.12.2026): точка подключения, типы звонков, порядок
 * блоков с другими правилами.
 */
describe('правило разбора agreed_step: подключение', () => {
    it('версия 4 (09.12.2026: исключение для завершения разговора клиентом), типы воронки продажи, блока классификатора нет', () => {
        expect(CALL_AGREED_STEP_RULE_VERSION).toBe(4);
        expect(CALL_REPORT_AGREED_STEP_CALL_TYPES).toEqual([
            'cold',
            'site_lead',
            'call',
            'presentation',
            'refine',
            'decision',
        ]);
        expect(ANALYSIS_RULE_SPECS.agreed_step).toEqual({
            version: 4,
            callTypes: CALL_REPORT_AGREED_STEP_CALL_TYPES,
            block: CALL_AGREED_STEP_BLOCK,
            classifyBlock: '',
        });
        expect(renderAnalysisRulesClassifyBlock(['agreed_step'])).toBe('');
        expect(PORTAL_ANALYSIS_RULE_TITLES.agreed_step).toBe(
            'Итоги разговора: шаг — только обоюдная договорённость; показ назначен, когда названы день и время совместного просмотра; „что предложили“ — комплект и цена',
        );
    });

    it('блок — у типов правила; оплата, приглашение, «другое» и тип не задан — без блока', () => {
        for (const callType of CALL_REPORT_AGREED_STEP_CALL_TYPES) {
            expect(renderAnalysisRulesBlock(['agreed_step'], callType)).toBe(
                CALL_AGREED_STEP_BLOCK,
            );
            expect(analysisRulesTagForType(['agreed_step'], callType)).toBe(
                'agreed-step@4',
            );
        }
        for (const callType of [
            'payment',
            'event_invite',
            'other',
            'irrelevant',
            null,
        ]) {
            expect(renderAnalysisRulesBlock(['agreed_step'], callType)).toBe(
                '',
            );
            expect(
                analysisRulesTagForType(['agreed_step'], callType),
            ).toBeNull();
        }
    });

    it('с другими правилами — оба блока в порядке перечня, метка тоже', () => {
        const all = ['agreed_step', 'connection_lost', 'cold_demo'] as const;
        expect(promptRulesFor(all, 'cold')).toEqual([
            'cold_demo',
            'agreed_step',
        ]);
        expect(renderAnalysisRulesBlock(all, 'call')).toBe(
            CALL_COLD_DEMO_BLOCK + CALL_AGREED_STEP_BLOCK,
        );
        expect(analysisRulesTagForType(all, 'call')).toBe(
            'cold-demo@1,agreed-step@4',
        );
        expect(renderAnalysisRulesBlock(all, 'presentation')).toBe(
            CALL_CHECKLIST_LOST_BLOCK + CALL_AGREED_STEP_BLOCK,
        );
        expect(analysisRulesTagForType(all, 'presentation')).toBe(
            'connection-lost@2,agreed-step@4',
        );
        expect(renderAnalysisRulesBlock(all, 'site_lead')).toBe(
            CALL_AGREED_STEP_BLOCK,
        );
    });

    it('текст блока: правило портала, поля итогов и приоритет над общими описаниями', () => {
        expect(CALL_AGREED_STEP_BLOCK.startsWith('\n\nПРАВИЛО ПОРТАЛА:')).toBe(
            true,
        );
        for (const marker of [
            'nextStep.set = false, outcome = postponed',
            'nextStep.kind = presentation',
            'nextStep.kind = callback',
            'nextStep.kind = offer или invoice',
            '«направьте, пусть будет»',
            '«позвоню в четверг, спрошу, как вам система» — «хорошо»',
            'nextStep.date и nextStep.time не заполняй',
            'ПУНКТ «5. ВЫХОД НА РЕШЕНИЕ» ЧЕК-ЛИСТА «ХВОСТ»',
            'hvostDone = false',
            // Версия 4: клиент закончил разговор — пункт не ✗, «Хвост» не false.
            'в фактах endedBy = client) до выхода на решение',
            'пункт не ✗, а null (не дошли), и «Хвост» из-за него не false (hvostDone = null)',
            'outcome = callback_dated: созвон — не продвижение',
            'КП счётом и договором не считается',
            'productsOffered пустой',
            'priceDiscussed = false',
            'поинтересовался мнением клиента о ней',
            'presentationDone = false',
            'открою вам доступ',
            'Определение типа звонка это правило не меняет.',
        ]) {
            expect(CALL_AGREED_STEP_BLOCK).toContain(marker);
        }
    });
});
