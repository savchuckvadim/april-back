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
        '4a585e940094a7285d3ffbc177f93f79f52496a96cdbba55f7521f3c40b9886a',
    call_focus_content:
        'eb4d57acc79c4ce97dc153d9a11bd9a9815a2b358f39ccc1162b56e1d8191248',
    call_focus_form:
        '00ac63b7d74b618d64dc1c0d65e5a1b418bccb299375ee34d31470ccebb42ce9',
    call_focus_movement:
        '8a4f9e53375ce56c94925e5ad237be4c053338556f58b0374297a25e13be1161',
    call_focus_synthesis:
        '6481fb8b846cd8069b80bd07f26e4570170dd4d91c11b40ab961e9163f81e380',
};

const FOCUS_CALL: Fingerprint = {
    call_focus_closing:
        '7355f1b0e4ce05d5a34733fe958dcd90b78c862e0c8337aeee2c24b034b4a193',
    call_focus_content:
        '60418697ae26d451870eabd922824a78a2285c08e24f999932997a059d191c1b',
    call_focus_form:
        '77619f8ed212a5cd9b1f3bd67b011ca1207629a3696e23785b2a9bbb55a0561e',
    call_focus_movement:
        'dc6672a895ffbb39f8d9ee97f5e5befbc36860b485e9431aa304d2fc5d08fd1c',
    call_focus_synthesis:
        '82ee616d43176562e9b45d7630e45bd0c33cfdeb85f5f41e184be83e22e5777f',
};

const METHODOLOGY_COLD =
    'c735dd58dd264791fb9efd69e9fbf6a7068acc02ecc94f45a10af3f6961e2e70';

/** Снимок заданий до правил разбора: сценарий → схема → sha256 задания. */
const BASE_PROMPT_FINGERPRINTS: Readonly<
    Record<PromptScenarioName, Fingerprint>
> = {
    'focus:cold': FOCUS_COLD,
    'focus:call': FOCUS_CALL,
    'focus:presentation': {
        call_focus_closing:
            '746e3c08caf4f3c79d8d5c57c878044561aebaa36aedb723f12cd5fd47024cfe',
        call_focus_content:
            'f045d4bc419822e7fe0ba88692bd018c21f41f3f24477c563470355a3568f852',
        call_focus_form:
            '308449717aa8c2da2a93102aa069e5dccef6750bca60ac409b81dbd62bf81d71',
        call_focus_movement:
            'c4c8ed5de40e3cf4ea3b860fd3d8fc3410d24dbb6daf2cfc93783c8d88247695',
        call_focus_synthesis:
            'fe8ba6ebfa8350be30e1561d8249571335951aaf2b6cc8e7bba96baf909ec303',
    },
    'focus:cold+methodology': {
        ...FOCUS_COLD,
        call_focus_methodology: METHODOLOGY_COLD,
    },
    'focus:call+methodology': {
        ...FOCUS_CALL,
        call_focus_methodology:
            '6afe0bdd98f50ea1ae2d3dfeecf16d797bd97bef44577bf213a508fd4711b455',
    },
    'focus:presentation+check': {
        call_focus_closing:
            'd4b0dc0f1d740df21e5f8c336e3a9f73a3b9be383a082ab85c1b76bd744f1c87',
        call_focus_content:
            '6acc0bb0b423521bcd1dfa252eae054664fa7949b9094e5f1fb08c6a194cc1c6',
        call_focus_form:
            '6ac25259060704285792d0dac9655dc169f4289860faad3014a6c22ea39eaf9d',
        call_focus_movement:
            'c28461552d3c07522dda084a44777545091b954bb023f4616ff048887b3781f8',
        call_focus_synthesis:
            '691299f219d0b3269e730e8ab2987f68d8cda6e26eacb9701aa9ccabe941fb0b',
    },
    'focus:cold+normal': {
        call_focus_closing:
            '3dc61691c6c2932b7fbdd9c9db52628902a51691c0dca9ee1d3c6b905f73859f',
        call_focus_content:
            '6f469696e77eb56024229a4f7d98cb3b03d53a91d928e8ce0011575f0a43a5e5',
        call_focus_form:
            'a7e40081531a7713996dcb8b5bc7064afc542cabe5c3eb49f56a2b9679a6461b',
        call_focus_movement:
            '17fe325c0dd5aaf12cfd20b8d2bf70b6e4679dbc76de322e551dbca6afeee272',
        call_focus_synthesis:
            '77c59dac262db0b1e2751a61b11092493ab26902ba94916230d2b4553ff70da5',
    },
    'methodologyPass:cold': { call_focus_methodology: METHODOLOGY_COLD },
    'deep:cold': {
        call_deep_analysis:
            'd6361fad1c645c8d97e65b4523d0e7c324cc9be2cdefc94a3ee316ccf871ee06',
    },
    'deep:call': {
        call_deep_analysis:
            '4cd6936422cf8fe432bb253039b7d198022c269b3b3be04d185ec351baa4eb5e',
    },
    'deep:presentation': {
        call_deep_analysis:
            'd6988a2f55ecf707dc2082b95d4b345c7ff6058b28254900a57827b3ab6491d6',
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
