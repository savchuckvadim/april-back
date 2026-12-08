/**
 * Страница разбора звонка на сайте «Отчёта»: маршруты, справочники значений
 * ответа и тексты для человека.
 */
import type { EvidenceNearRule } from '@lib/call-lib/call-report/transcript-anchor';
import type { CallReportNextStepKind } from '@lib/portal-lib/pbx/pbx-aicall-smart';

/** Карточка звонка по ссылке-пропуску. */
export const CALL_PAGE_ROUTE = 'call-page/:token' as const;
/** Ссылки на страницы разбора для списка звонков — под сессией портала. */
export const CALL_PAGE_LINKS_ROUTE = 'call-page/links' as const;
/** Сколько звонков можно запросить за один раз. */
export const CALL_PAGE_LINKS_MAX = 100;
/** Запись разговора потоком. */
export const CALL_PAGE_AUDIO_ROUTE = 'call-page/:token/audio' as const;

export const CALL_PAGE_TONES = ['good', 'bad', 'warn', 'neutral'] as const;
export type CallPageTone = (typeof CALL_PAGE_TONES)[number];

export const CALL_PAGE_HIGHLIGHT_KINDS = [
    'signal',
    'objection',
    'risk',
    'methodology',
    'issue',
    'price',
    // Ход разговора: начало выяснения потребностей, показа и договорённость
    // о следующем шаге (время из разбора focus-v3.2).
    'moment',
    // Цитата «как было» раздела разбора. Бейджем над расшифровкой не
    // выводится: отдаётся отдельным списком `sectionHighlights`.
    'section',
    // Места пунктов разбора (focus-v3.4): потребность, пункт «хвоста», блок
    // 5К — тоже без бейджа, в `sectionHighlights`.
    'need',
    'hvost',
    'five_k',
] as const;
export type CallPageHighlightKind = (typeof CALL_PAGE_HIGHLIGHT_KINDS)[number];

/** Названия групп подсветок — подписи бейджей. */
export const CALL_PAGE_HIGHLIGHT_KIND_TITLES: Readonly<
    Record<CallPageHighlightKind, string>
> = {
    signal: 'Ошибки менеджера',
    objection: 'Возражения',
    risk: 'Сигналы риска',
    methodology: 'Методика',
    issue: 'Сбои',
    price: 'Цены',
    moment: 'Ход разговора',
    section: 'Разделы разговора',
    need: 'Потребности',
    hvost: 'Хвост',
    five_k: '5К',
};

/** С какой оценки раздела (1–10) он «хороший» и «средний» — как на сайте. */
export const CALL_PAGE_SECTION_SCORE_GOOD = 7;
export const CALL_PAGE_SECTION_SCORE_FAIR = 5;

/**
 * Проверка места без найденной цитаты (решение 18.11.2026): время из разбора
 * принимается, только если в ±20 с от него звучит не меньше 60 % значимых
 * слов цитаты (длиннее 3 букв). Иначе кнопки «Показать в разговоре» нет.
 */
export const CALL_PAGE_PLACE_NEAR_RULE: EvidenceNearRule = {
    beforeSec: 20,
    afterSec: 20,
    minWordLetters: 4,
    minWordShare: 0.6,
};

/**
 * Подписи строк «Итогов разговора», по которым вид разбора портала их
 * находит (call-view): продвижение сделки — его балл, чек-листы и сверка с
 * отчётом менеджера (она по «хвосту» и 5К) — целиком.
 */
export const CALL_PAGE_FACT_LABELS = {
    dealProgress: 'Продвижение сделки',
    hvost: 'Чек-лист ХВОСТ',
    fiveK: 'Чек-лист 5К',
    reportComparison: 'Сверка с отчётом менеджера',
} as const;

/**
 * Итог чек-листа словами — начало значения строки «Чек-лист …»: выполнен,
 * не выполнен; не оценён — итога нет (обрыв связи), а текст разбора есть.
 */
export const CALL_PAGE_CHECKLIST_HEADS = {
    done: 'выполнен',
    missed: 'не выполнен',
    unrated: 'не оценён',
} as const;

/** Пометка о неполном разборе, когда оценки или разделы скрыты видом разбора. */
export const CALL_PAGE_INCOMPLETE_NOTE_NEUTRAL = 'Разбор ещё дополняется.';

/**
 * «Результат звонка» у исхода «продвинут» по виду назначенного шага (все
 * порталы, 07.12.2026): вместо общей подписи «Продвинут: показ, доступ, КП
 * или счёт». Созвон, «другое», вид не задан — общая подпись.
 */
export const CALL_PAGE_ADVANCED_OUTCOME_TITLES: Readonly<
    Partial<Record<CallReportNextStepKind, string>>
> = {
    presentation: 'Назначен показ',
    offer: 'Договорились: клиент рассмотрит КП',
    invoice: 'Договорились о счёте',
    demo_access: 'Договорились о тестовом доступе',
};

/**
 * «Что предлагали» при правиле портала agreed_step: на презентации, доработке
 * и решении клиенту ничего не предложили купить.
 */
export const CALL_PAGE_NOTHING_OFFERED_TITLE = 'ничего не предложили';

/** Шкала продвижения сделки в итогах: «3 из 5». */
export const CALL_PAGE_DEAL_PROGRESS_SCALE = 5;

/** Балл продвижения сделки словами — начало значения строки итогов. */
export const dealProgressScoreTitle = (score: number): string =>
    `${score} из ${CALL_PAGE_DEAL_PROGRESS_SCALE}`;

/** Подписи моментов разговора. */
export const CALL_PAGE_MOMENT_TITLES = {
    needs: 'Выяснение потребностей',
    presentation: 'Начало презентации',
    nextStep: 'Договорённость о следующем шаге',
} as const;

export const CALL_PAGE_SPEAKERS = ['manager', 'client'] as const;
export type CallPageSpeaker = (typeof CALL_PAGE_SPEAKERS)[number];

export const CALL_PAGE_CHECKPOINT_STATUSES = [
    'done',
    'missed',
    'not_applicable',
] as const;
export type CallPageCheckpointStatus =
    (typeof CALL_PAGE_CHECKPOINT_STATUSES)[number];

export const CALL_PAGE_CHECKPOINT_STATUS_TITLES: Readonly<
    Record<CallPageCheckpointStatus, string>
> = {
    done: 'Выполнен',
    missed: 'Пропущен',
    not_applicable: 'Не относится к звонку',
};

/** Статусы пункта-ошибки методики: done — ошибка была, missed — не было. */
export const CALL_PAGE_CHECKPOINT_ERROR_STATUS_TITLES: Readonly<
    Record<CallPageCheckpointStatus, string>
> = {
    done: 'Ошибка допущена',
    missed: 'Ошибки нет',
    not_applicable: 'Не относится к звонку',
};

/** Пункт не проверен: запрос его группы к модели не удался. */
export const CALL_PAGE_CHECKPOINT_UNCHECKED_TITLE = 'Не проверено из-за сбоя';

/** Вердикт «выполнен» спорный (проверка вердиктов методики). */
export const CALL_PAGE_CHECKPOINT_DISPUTED_TITLE = 'Спорно';

/** Правило не оценено: его условие — спорный пункт. */
export const CALL_PAGE_CHECKPOINT_DISPUTED_DEPENDENCY_TITLE =
    'Не оценено: зависит от спорного пункта';

/** Ответы модели по пункту разошлись (голосование) — вердикта нет. */
export const CALL_PAGE_CHECKPOINT_UNSTABLE_TITLE =
    'Не определить: ответы разошлись';

/**
 * Подпись уровня цели по его итогу: достигнут, нет, не определить; у цели,
 * до которой разговор не дошёл, — «не оценивается».
 */
export const CALL_PAGE_GOAL_LEVEL_STATUS_TITLES = {
    achieved: 'достигнута',
    missed: 'не достигнута',
    unknown: 'не определить',
    unjudged: 'не оценивается',
} as const;

/**
 * Подписи цели целиком: все уровни не достигнуты; не все критерии удалось
 * оценить (спорно, не проверено, нет итога); разговор до цели не дошёл —
 * все критерии «неприменимо» (до нужного человека не дозвонились, связь
 * оборвалась в начале): менеджера за это не винят, и «не определена»
 * читалась бы как сбой разбора (08.12.2026).
 */
export const CALL_PAGE_GOAL_STATUS_TITLES = {
    missed: 'Цель не достигнута',
    unknown: 'Цель не определена: не все критерии удалось оценить',
    unjudged: 'Цель не оценивается: разговор до неё не дошёл',
} as const;

/** Подпись критерия, которого нет среди строк пунктов: код людям не показываем. */
export const CALL_PAGE_GOAL_CRITERION_FALLBACK_TITLE = 'Пункт методики';

/** Подпись достигнутого уровня цели: «Цель-минимум: достигнута». */
export const callPageGoalAchievedTitle = (levelTitle: string): string =>
    `${levelTitle}: ${CALL_PAGE_GOAL_LEVEL_STATUS_TITLES.achieved}`;

/** Тексты ошибок для человека: без кодов и названий сервисов. */
export const CALL_PAGE_MESSAGES = {
    invalidLink: 'Ссылка недействительна или отозвана',
    noAnalysis: 'По этому звонку ещё нет разбора',
    noAudio: 'Запись разговора недоступна',
} as const;

/** Сколько секунд помним адрес записи и имя менеджера. */
export const CALL_PAGE_AUDIO_URL_TTL_SEC = 10 * 60;
export const CALL_PAGE_MANAGER_NAME_TTL_SEC = 60 * 60;
