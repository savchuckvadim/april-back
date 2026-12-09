import { Logger } from '@nestjs/common';
import { CALL_AGREED_STEP_BLOCK } from '../contracts/call-agreed-step.contract';
import { CALL_CHECKLIST_LOST_BLOCK } from '../contracts/call-checklist-connection-lost.contract';
import { CALL_CLIENT_STORY_BLOCK } from '../contracts/call-client-story.contract';
import { CALL_COLD_DEMO_BLOCK } from '../contracts/call-cold-demo.contract';
import { promptFingerprint } from './analysis-rules.fixture';
import {
    AGREED_STEP_SCENARIOS,
    CHECKLIST_SCENARIOS,
    CLIENT_STORY_SCENARIOS,
    COLD_DEMO_SCENARIOS,
    PROMPT_SCENARIO_NAMES,
    scenarioCalls,
    scenarioFingerprint,
    type PromptScenarioName,
} from './analysis-rules.prompt-scenarios';

/**
 * ПОКА У ПОРТАЛА ПРАВИЛ РАЗБОРА НЕТ, ЗАДАНИЕ МОДЕЛИ ПОБАЙТНО ПРЕЖНЕЕ на всех
 * путях: фокус-проходы, синтез, проход методики (в разборе и отдельно — при
 * проверке черновика), цельный разбор; с методикой, со строгостью
 * презентации и с обязательной отчётностью. Переразбор, догон и
 * предпросмотр идут через тот же фокус-разбор.
 *
 * Отпечатки сняты с кода ДО правил разбора (863c8eba, 02.12.2026) теми же
 * сценариями (analysis-rules.prompt-scenarios). Правка, которая их меняет,
 * протекла в задание портала без правил — чинить код, а не отпечатки.
 * Исключение — намеренная правка задания для всех порталов с подъёмом
 * версии: 07.12.2026 (focus-v3.7, «Специалист по закупкам») пересняты
 * отпечатки call_focus_form и call_deep_analysis, остальные прежние; в той же
 * версии (на прод ещё не выходила) 07.12.2026 — факт «что показывали»
 * (productsShown): пересняты call_focus_content и call_deep_analysis.
 * 09.12.2026 (focus-v3.9, решение владельца: клиент сам закончил разговор —
 * не обрыв связи; что не считается возражением) пересняты все отпечатки:
 * общее правило «ОБРЫВ СВЯЗИ» стоит в каждом задании, включая проход
 * методики.
 *
 * С правилом холодного звонка (cold_demo) задание холодного и звонка под
 * презентацию — то же задание плюс блок правила, и только он; с правилом
 * обрыва связи (connection_lost) — то же у звонков с чек-листами; с обоими
 * — каждый тип получает только свой блок; задание остальных типов прежнее.
 * С правилом «итоги — договорённость» (agreed_step, 07.12.2026) — блок у
 * всех типов сценариев, вместе с блоком холодного или обрыва связи — после
 * него (порядок перечня). С правилом «контекст работы с клиентом»
 * (client_story, 07.12.2026) — блок в тех же заданиях, последним.
 */

type Fingerprint = Record<string, string>;

/** Блоки всех правил — чужих для типа в задании быть не должно. */
const ALL_BLOCKS: readonly string[] = [
    CALL_COLD_DEMO_BLOCK,
    CALL_CHECKLIST_LOST_BLOCK,
    CALL_AGREED_STEP_BLOCK,
    CALL_CLIENT_STORY_BLOCK,
];

const FOCUS_COLD: Fingerprint = {
    call_focus_closing:
        '19d0e7af1e5073eccfceb0f5032d64878e51ff73d845d551f8365f0a928ec289',
    call_focus_content:
        'b3a0af0a62600e04472c132a35e4230780ccba11e651849126ebaa9023755211',
    call_focus_form:
        'a310de9da5d2eb7d51d49cd92a41b96cc0d78447d0a4c3d8dd9d0520684762c3',
    call_focus_movement:
        '548a12d4f5aacde493c1a4054a7ff106725e1f4eb60a7398128ca4a27e966530',
    call_focus_synthesis:
        '730e4cb3620f25143b97bedd76d6d0ae35e38bdfc9e56e18e2851108512480f5',
};

const FOCUS_CALL: Fingerprint = {
    call_focus_closing:
        'c5afb4d4be98c57354346df86f1f0fd4303db3a33683700bd05a11180e9eed53',
    call_focus_content:
        'c8258e5f2171f5fe607076256e28aeb833eb90fc5a6799b16f0c18e096a4216f',
    call_focus_form:
        'd4e8569c14ee141288a70bc017a39d3ada12c3200a5cd24bf9e0ddabb5a1d290',
    call_focus_movement:
        'bafcab1a136276b8416c0bc2aa150443974fa7d6bb004867e39f4aa232159635',
    call_focus_synthesis:
        '7581c7756428da7971ea54e061513f1d2363d23dda5c2b47c5b6d471f0e6ca4f',
};

const METHODOLOGY_COLD =
    '19bbfec5ff6e50d14393f45302f9814f7e3be1cd9c7b23f21f374601c6af5e71';

/** Снимок заданий до правил разбора: сценарий → схема → sha256 задания. */
const BASE_PROMPT_FINGERPRINTS: Readonly<
    Record<PromptScenarioName, Fingerprint>
> = {
    'focus:cold': FOCUS_COLD,
    'focus:call': FOCUS_CALL,
    'focus:presentation': {
        call_focus_closing:
            '4ea17a56b024a59d6e6f4083503430fb66c031081507f545c894f0f9d0c64a11',
        call_focus_content:
            '4e7c53297ca4225e60898726646b2ff5ff83569672055279b8dd17e9bd1ac886',
        call_focus_form:
            '66c5572335d6455b35811ef9d924f9e1f30dadb6638f90a20c23342f4f188f0d',
        call_focus_movement:
            '415279d142d14e70442779e0a488372014518b320f3db8f8197ab3c3041d48f6',
        call_focus_synthesis:
            'a1ef7f47048c3ed76c91eee3847c1f297760fd65ce9b259bac851a1a472eff4f',
    },
    'focus:cold+methodology': {
        ...FOCUS_COLD,
        call_focus_methodology: METHODOLOGY_COLD,
    },
    'focus:call+methodology': {
        ...FOCUS_CALL,
        call_focus_methodology:
            '3cad697fbf605ef1fa27f7516c18a1f703d94bff0affea09887b65a513bdbc29',
    },
    'focus:presentation+check': {
        call_focus_closing:
            '424aee5be3bf0a207662c20fa3c58c5cb315885e75dc1e2f1b908361d35fa326',
        call_focus_content:
            '8312197c04cc625e36fd16c393625a09ef68ed141f29a5484250926717e10d81',
        call_focus_form:
            'f25f376ee3c917d97c9bd885d361963fcb7712a0182168cb901ffafb6ecb8b4f',
        call_focus_movement:
            'a272f0b169d586d7fb58521d8563a1e8ee83d08796631b25a0f549a3cb45bfd3',
        call_focus_synthesis:
            'e1d3a2c3b37b3f52e63878aa138a81fe2aa533ff1f86b0dd41c7b2ad3701e1d4',
    },
    'focus:cold+normal': {
        call_focus_closing:
            '2d366d2d898622083861abae2c0a62e71f9f6482aa3f9bce3f6d5e79fff07fbc',
        call_focus_content:
            'fcf24bc1df01fd77fca796e121b9219d0595401b0d524964f5af34a4fba4db79',
        call_focus_form:
            '8d78099a9ba09081c326265f39c253be9fe6c883af82f404390076ab9a0bc363',
        call_focus_movement:
            '8ff6f95839b85ba47b3ef1b4a6a23ea831779f0caf95a0cd76b87cafa32adde9',
        call_focus_synthesis:
            'e43e84c839217026b2e9379a9f45b48a48b12a0fda87a10167284d933b174169',
    },
    'methodologyPass:cold': { call_focus_methodology: METHODOLOGY_COLD },
    'deep:cold': {
        call_deep_analysis:
            '72ca8f033fc1d7e75ccd08ea3ae3bf5b87bb40393e4bd099b363d7f7d8723822',
    },
    'deep:call': {
        call_deep_analysis:
            'f1549a02bc6927bc669c40de98e237313321972f60eebf65975fa8fddd64c442',
    },
    'deep:presentation': {
        call_deep_analysis:
            'fb95aed9f78da5edfd0431f6fa51d4fe7c239ce5b76250c19b972770bb4c237a',
    },
};

describe('правила разбора портала: без правил задание побайтно прежнее', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it.each(PROMPT_SCENARIO_NAMES)(
        '%s: настройки без поля, пустой набор и null — снимок до правил',
        async name => {
            for (const extra of [
                {},
                { analysisRules: [] },
                { analysisRules: null },
            ]) {
                expect(await scenarioFingerprint(name, extra)).toEqual(
                    BASE_PROMPT_FINGERPRINTS[name],
                );
            }
        },
    );

    /**
     * Блоки, которые правила `rules` дописывают к заданию сценария, в
     * порядке перечня (холодный, обрыв связи, итоги — договорённость).
     */
    const blocksOf = (
        name: PromptScenarioName,
        rules: readonly string[],
    ): string[] => [
        ...(rules.includes('cold_demo') && COLD_DEMO_SCENARIOS.includes(name)
            ? [CALL_COLD_DEMO_BLOCK]
            : []),
        ...(rules.includes('connection_lost') &&
        CHECKLIST_SCENARIOS.includes(name)
            ? [CALL_CHECKLIST_LOST_BLOCK]
            : []),
        ...(rules.includes('agreed_step') &&
        AGREED_STEP_SCENARIOS.includes(name)
            ? [CALL_AGREED_STEP_BLOCK]
            : []),
        ...(rules.includes('client_story') &&
        CLIENT_STORY_SCENARIOS.includes(name)
            ? [CALL_CLIENT_STORY_BLOCK]
            : []),
    ];

    const RULE_SETS: readonly (readonly string[])[] = [
        ['cold_demo'],
        ['connection_lost'],
        ['cold_demo', 'connection_lost'],
        ['agreed_step'],
        ['cold_demo', 'agreed_step'],
        ['connection_lost', 'agreed_step'],
        ['cold_demo', 'connection_lost', 'agreed_step'],
        ['client_story'],
        ['agreed_step', 'client_story'],
        ['cold_demo', 'connection_lost', 'agreed_step', 'client_story'],
    ];

    it.each(
        RULE_SETS.flatMap(rules =>
            PROMPT_SCENARIO_NAMES.map(name => [rules.join('+'), name] as const),
        ),
    )(
        'правила %s, %s: у типов правил — прежнее задание плюс их блоки по разу в порядке перечня, у остальных — снимок до правил',
        async (rulesKey, name) => {
            const rules = rulesKey.split('+');
            const calls = await scenarioCalls(name, { analysisRules: rules });
            const blocks = blocksOf(name, rules);
            for (const call of calls) {
                // Блоки правил подряд в порядке перечня, каждый ровно раз.
                if (blocks.length > 0) {
                    expect(call.system.split(blocks.join(''))).toHaveLength(2);
                }
                for (const block of blocks) {
                    expect(call.system.split(block)).toHaveLength(2);
                }
                // Чужих для типа блоков в задании нет.
                for (const block of ALL_BLOCKS) {
                    if (!blocks.includes(block)) {
                        expect(call.system.includes(block)).toBe(false);
                    }
                }
            }
            expect(
                promptFingerprint(
                    calls.map(call => ({
                        ...call,
                        system: blocks.reduce(
                            (system, block) => system.replace(block, ''),
                            call.system,
                        ),
                    })),
                ),
            ).toEqual(BASE_PROMPT_FINGERPRINTS[name]);
        },
    );

    it('правила холодного звонка и обрыва связи в одном задании не встречаются', async () => {
        for (const name of PROMPT_SCENARIO_NAMES) {
            const calls = await scenarioCalls(name, {
                analysisRules: ['cold_demo', 'connection_lost'],
            });
            for (const call of calls) {
                expect(
                    call.system.includes(CALL_COLD_DEMO_BLOCK) &&
                        call.system.includes(CALL_CHECKLIST_LOST_BLOCK),
                ).toBe(false);
            }
        }
    });

    it('правило «итоги — договорённость» идёт во все задания сценариев: фокус-проходы, синтез, методика, цельный разбор', async () => {
        for (const name of PROMPT_SCENARIO_NAMES) {
            const calls = await scenarioCalls(name, {
                analysisRules: ['agreed_step'],
            });
            expect(calls.length).toBeGreaterThan(0);
            for (const call of calls) {
                expect(call.system.split(CALL_AGREED_STEP_BLOCK)).toHaveLength(
                    2,
                );
            }
        }
    });

    it('правило «контекст работы с клиентом» идёт в те же задания, что «итоги — договорённость»', async () => {
        for (const name of PROMPT_SCENARIO_NAMES) {
            const agreed = await scenarioCalls(name, {
                analysisRules: ['agreed_step'],
            });
            const story = await scenarioCalls(name, {
                analysisRules: ['client_story'],
            });
            const withAgreed = agreed
                .filter(call => call.system.includes(CALL_AGREED_STEP_BLOCK))
                .map(call => call.schema);
            const withStory = story
                .filter(call => call.system.includes(CALL_CLIENT_STORY_BLOCK))
                .map(call => call.schema);
            expect(withStory.length).toBeGreaterThan(0);
            expect(withStory).toEqual(withAgreed);
        }
    });
});
