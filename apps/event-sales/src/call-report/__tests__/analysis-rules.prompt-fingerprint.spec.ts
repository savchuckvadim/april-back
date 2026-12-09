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
 * методики. В той же версии (ревью 09.12.2026, до выкладки) пересняты ещё
 * раз: признак endedBy в фактах и схемах, уточнённое правило «ОБРЫВ СВЯЗИ»,
 * правила портала connection_lost v2 и agreed_step v4.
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
        '900173793a08e2ba98183bd4a777eac5811f8791f9b4881f4e896fcc5f0e7477',
    call_focus_content:
        '6b28899b69cbdaf86e9084e93050077cc4ab842e900716f7811f2b46e06a1bef',
    call_focus_form:
        'cf18c49a0b991c46e25da5bc7993023762f1a591de635cd5fd9e7ee72377ff4d',
    call_focus_movement:
        '891cc4753e788db980a10a5aa6910af553ec13789e434171416aec19efba8b58',
    call_focus_synthesis:
        '7196fa42cc0f1ccc3d70cf7782fd14f5eeb4d1a298bdd845dd26170e2f5af10b',
};

const FOCUS_CALL: Fingerprint = {
    call_focus_closing:
        'f2362ffa9d7e2ecbad9621dc14b0082430a2628bc04e1cbf1c3730f5f975b93b',
    call_focus_content:
        '950a3f8bf725919760eefb6e036da290c9fb9a52dfe0a78a7b9d1aab47b030ec',
    call_focus_form:
        '697081a42dc42527f5c02ae8d1a8f7251a08442964040d022daa254d77bb4d33',
    call_focus_movement:
        'a2d57327470ea039195e9d173e87befca9404b47e9d4a650b809f18b6f83b451',
    call_focus_synthesis:
        '15c183ef1137817b2f6f88a8ce3a108f6e3ae54b189017c57434f9e1a62da3d6',
};

const METHODOLOGY_COLD =
    'b5b5326665351995adf786909fbc02cbb1a81e964b834f343816cd107c095e98';

/** Снимок заданий до правил разбора: сценарий → схема → sha256 задания. */
const BASE_PROMPT_FINGERPRINTS: Readonly<
    Record<PromptScenarioName, Fingerprint>
> = {
    'focus:cold': FOCUS_COLD,
    'focus:call': FOCUS_CALL,
    'focus:presentation': {
        call_focus_closing:
            '2dd7fc581f63d85cf17dcb90d6c265cc106881c4667b6a2b172f286bdfc76e3a',
        call_focus_content:
            '135fafe786ae4b59c9dd1acef2d9fe199870bb66a1ab9b2fc79a5124286f1594',
        call_focus_form:
            'aaaba0f04b00ad200287db9d0c4436ea1525cb9b854ce82ae644923c5531ef58',
        call_focus_movement:
            '312b019f4874761edfb1d992476b2d9e10e6b9898a3f02e868b28fc57229fd25',
        call_focus_synthesis:
            '71faf1224517ca88768ae626c4f6b627a7808be5ef86018eac8e191e448edbfd',
    },
    'focus:cold+methodology': {
        ...FOCUS_COLD,
        call_focus_methodology: METHODOLOGY_COLD,
    },
    'focus:call+methodology': {
        ...FOCUS_CALL,
        call_focus_methodology:
            '6152c74020838a3e9205c78252b2393e529a4bc106c32a04c8e3751c9f924c90',
    },
    'focus:presentation+check': {
        call_focus_closing:
            '872574f7ec03a16ce0678c3c248917933a5ec4ca0f0da15286f1984a8a087d6b',
        call_focus_content:
            '23743bd3beb4c7362b23675c0d7fcb16f93d289a07f4e8b513f473a992a7be89',
        call_focus_form:
            '2ab8e33d9a1f7cdb3d979c5c06b606058b6b0f70477642be83e5c7fabdce22f9',
        call_focus_movement:
            '4be147eac676c557cc4488fb92e93375d8be7f88b1057580cc0aa31cdba60668',
        call_focus_synthesis:
            '2a13c37e3a1fe4c6137b02d258803ab1df330942f22cacac678054ba98822a0a',
    },
    'focus:cold+normal': {
        call_focus_closing:
            'ca80438f3a53df2bfef7ff060c4d5212c0314f0f119b25510dbc4ddfe8686423',
        call_focus_content:
            '328df9685d81be8bf3813b036038fe1792a56623d4215a0af68c53758743bfea',
        call_focus_form:
            '87bb8a4b0c95776b1b6364bbf4eaf9c103fc381d2bd22f40521f6c1478b5a9fe',
        call_focus_movement:
            '9d63b767f95554a68028650bbf1d4e5021f22e90e58c938827e457f959485940',
        call_focus_synthesis:
            'f218c13666999fc254d1fa025ed225d40e84a03740647d735c69ca4da5adbff9',
    },
    'methodologyPass:cold': { call_focus_methodology: METHODOLOGY_COLD },
    'deep:cold': {
        call_deep_analysis:
            'e2d5a90ad94b3d4af635c3e0f26e789f9f0753a6dc9c0371edc3e4721998d21f',
    },
    'deep:call': {
        call_deep_analysis:
            '0e9d06083eb3ffc7c8509b53d99c93bfbc8a38fd72349ee99c781fa782f86766',
    },
    'deep:presentation': {
        call_deep_analysis:
            'b15a10387a88f630ec2c50a79b07bc0b78843ce5747c8aa36eaa74d76f14f174',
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
