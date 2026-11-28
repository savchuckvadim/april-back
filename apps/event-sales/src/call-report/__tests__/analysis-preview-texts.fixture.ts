import type { AnalysisPreviewTextSet } from '@lib/call-lib/call-report/analysis-preview';

/**
 * Подставки тестов текстов разбора в результате проверки: проверочный
 * разбор с полным набором текстов, действующий разбор и ожидаемые тексты.
 */

/** Проверочный разбор с полным набором текстов (как его отдаёт приём разбора). */
export const FULL_AFTER = {
    summary: 'Менеджер провёл презентацию, клиент попросил счёт.',
    scoreExplanation: 'Хорошее выявление потребностей, слабое закрытие.',
    employeeRecommendations: 'Назначать дату следующего контакта.',
    recommendations: ['Уточнять, кто принимает решение', '', 7],
    speechAnalysis: 'Говорит уверенно, но перебивает клиента.',
    hvostAnalysis: 'Спросил о решении, шаг не предложил.',
    fiveKAnalysis: 'Не выяснены коллеги клиента.',
    reportComparison: 'В отчёте указан показ, в разговоре его не было.',
    refusalReason: 'Уже пользуются другой системой.',
    coachingPriority: 'planned',
    outcome: 'callback_dated',
    score: 7,
    nextStep: {
        set: true,
        description: 'Показ системы по видеосвязи',
        date: '2026-12-03',
        time: 'после обеда',
        goal: 'показать систему директору',
        clientAction: 'Соберёт вопросы бухгалтерии',
        managerAction: 'Пришлёт счёт',
        kind: 'presentation',
        startSec: 1284,
    },
    sections: [
        {
            section: 'NEEDS',
            relevance: 100,
            score: 6,
            analysis: 'Задал два вопроса о задачах.',
            advice: 'Уточнять, кто принимает решение.',
            asWas: 'А что у вас сейчас по отчётности?',
            weaknesses: 'Не выяснил лицо, принимающее решение.',
            alternatives: [
                'Кто у вас принимает решение о покупке?',
                'Кто ещё участвует в выборе системы?',
            ],
            quote: 'у нас всё в экселе',
            startSec: 95,
        },
        // Раздел без единого текста — в набор не попадает.
        { section: 'GREETING', relevance: 100, score: 8, quote: null },
    ],
    objections: [
        {
            objection: 'Дорого для нашей организации',
            handling: 'Назвал рассрочку',
            handled: false,
            category: 'price',
            quote: 'это слишком дорого',
            outcome: 'disengaged',
            reaction: 'clarify',
            startSec: 300,
        },
    ],
    methodology: {
        code: 'polyansky',
        version: 'v1',
        title: 'Методика презентации',
        checkpoints: [
            {
                code: 'pres.needs_first',
                title: 'Выяснил задачи клиента до показа',
                status: 'done',
                mandatory: true,
                source: 'model',
                quote: 'расскажите, чем занимается бухгалтерия',
                startSec: 100,
                endSec: 110,
            },
            {
                code: 'pres.price',
                title: 'Назвал цену после выгоды',
                status: 'missed',
                mandatory: true,
                source: 'rule',
                quote: null,
                startSec: null,
                endSec: null,
            },
            {
                code: 'pres.optional',
                title: 'Предложил второй продукт',
                status: 'not_applicable',
                mandatory: false,
                source: 'model',
                quote: null,
                startSec: null,
                endSec: null,
            },
        ],
        checkpointsDone: 1,
        checkpointsTotal: 2,
        spirals: null,
        spiralsFull: null,
        spiralsMinFull: null,
    },
    dealProgress: {
        score: 3,
        before: 'Клиент знал о системе понаслышке.',
        after: 'Клиент согласился на показ.',
        why: 'Договорились о показе, но без даты.',
        whyNotHigher: 'Не названа дата показа.',
    },
};

/** Действующий разбор: короткий, без методики и возражений. */
export const ACTIVE_BEFORE = {
    summary: 'Презентация прошла, клиент думает.',
    coachingPriority: 'urgent',
    outcome: 'postponed',
    nextStep: { set: false },
    sections: [
        { section: 'NEEDS', relevance: 100, score: 5, asWas: 'Что у вас?' },
    ],
};

/** Ожидаемые тексты проверочного разбора: русские подписи вместо кодов. */
export const EXPECTED_AFTER: AnalysisPreviewTextSet = {
    summary: 'Менеджер провёл презентацию, клиент попросил счёт.',
    scoreExplanation: 'Хорошее выявление потребностей, слабое закрытие.',
    employeeRecommendations: 'Назначать дату следующего контакта.',
    recommendations: ['Уточнять, кто принимает решение'],
    speechAnalysis: 'Говорит уверенно, но перебивает клиента.',
    hvostAnalysis: 'Спросил о решении, шаг не предложил.',
    fiveKAnalysis: 'Не выяснены коллеги клиента.',
    reportComparison: 'В отчёте указан показ, в разговоре его не было.',
    refusalReason: 'Уже пользуются другой системой.',
    coachingPriority: 'Плановый разбор',
    outcome: 'Перезвон с датой',
    nextStep: {
        set: true,
        description: 'Показ системы по видеосвязи',
        date: '2026-12-03',
        time: 'после обеда',
        goal: 'показать систему директору',
        clientAction: 'Соберёт вопросы бухгалтерии',
        managerAction: 'Пришлёт счёт',
        kind: 'Показ системы',
    },
    sections: [
        {
            title: 'Выявление потребностей',
            analysis: 'Задал два вопроса о задачах.',
            advice: 'Уточнять, кто принимает решение.',
            asWas: 'А что у вас сейчас по отчётности?',
            weaknesses: 'Не выяснил лицо, принимающее решение.',
            alternatives: [
                'Кто у вас принимает решение о покупке?',
                'Кто ещё участвует в выборе системы?',
            ],
            quote: 'у нас всё в экселе',
        },
    ],
    objections: [
        {
            objection: 'Дорого для нашей организации',
            handled: false,
            handling: 'Назвал рассрочку',
            reaction: 'уточнил вопросом',
            quote: 'это слишком дорого',
            outcome: 'клиент ушёл из разговора',
        },
    ],
    methodology: {
        title: 'Методика презентации',
        checkpoints: [
            {
                title: 'Выяснил задачи клиента до показа',
                status: 'выполнен',
                comment: 'расскажите, чем занимается бухгалтерия',
            },
            { title: 'Назвал цену после выгоды', status: 'пропущен' },
            {
                title: 'Предложил второй продукт',
                status: 'не применимо',
            },
        ],
    },
    dealProgress: {
        score: 3,
        before: 'Клиент знал о системе понаслышке.',
        after: 'Клиент согласился на показ.',
        why: 'Договорились о показе, но без даты.',
        whyNotHigher: 'Не названа дата показа.',
    },
};
