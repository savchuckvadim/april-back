import { Logger } from '@nestjs/common';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { FlowBitrix } from '../../shared/side-flow';
import { toMultiFieldEntryText } from '@lib/bitrix/consts/batch.consts';
import { QuestionnaireAnswerPurpose } from '../../shared/questionnaire-answers';
import {
    PRES_COMMENTS_LIMIT as COMMENTS_LIMIT,
    PresentationFlowResult,
} from '../constants/presentation-flow.const';
import {
    isPresentationMoveOutcome,
    PRESENTATION_OUTCOME,
    PresentationOutcome,
    presentationResultCode,
} from '../lib/presentation-outcome';
import {
    BxRow,
    PresentationFlowRun,
} from '../types/presentation-flow-run.type';
import { PresElementFieldsBuilder } from './pres-element-fields.builder';
import { PresElementLinksBuilder } from './pres-element-links.builder';
import { presStageForOutcome, presStageId } from './pres-stage.resolver';
import { PresElementLookupService } from './pres-element-lookup.service';
import { PresBacklinkService } from './pres-backlink.service';

/** id созданного элемента из ответа `crm.item.add`; иначе null. */
function itemIdOf(response: unknown): number | null {
    const item = (response as { result?: { item?: { id?: unknown } } })?.result
        ?.item;
    const id = Number(item?.id);
    return Number.isFinite(id) && id > 0 ? id : null;
}

/**
 * ЗАПИСЬ элемента презентации: план → создать, отчёт → закрыть/перенести
 * открытый (или создать спонтанный) — зеркало ZprElementWriterService.
 *
 * Ремонтируешь «создалась/закрылась не так» — сцены здесь, а реквизит по
 * специализированным модулям: поля — pres-element-fields.builder, связи —
 * pres-element-links.builder, стадии — pres-stage.resolver, выбор «какой
 * элемент тот самый» — pres-element-lookup, обратная ссылка —
 * pres-backlink.
 *
 * `bitrix`/`portal` приходят в конструктор — класс создаётся на прогон
 * джоба, а не инжектится: инстанс Битрикса привязан к домену портала
 * (правило CLAUDE.md).
 */
export class PresElementWriterService {
    private readonly logger = new Logger(PresElementWriterService.name);
    private readonly lookup: PresElementLookupService;
    private readonly backlink: PresBacklinkService;

    constructor(
        private readonly bitrix: FlowBitrix,
        portal: PortalModel,
    ) {
        this.lookup = new PresElementLookupService(bitrix);
        this.backlink = new PresBacklinkService(bitrix, portal);
    }

    /** План презентации → элемент в «Запланирована». */
    async createPlanned(
        run: PresentationFlowRun,
    ): Promise<PresentationFlowResult> {
        const { info, job, now } = run;
        const fields_ = new PresElementFieldsBuilder(run);
        const links = new PresElementLinksBuilder(run);
        const fields: BxRow = {
            title: `Презентация: ${job.planName || job.planDeadline || now}`,
            stageId: presStageId(info, 'pres_plan'),
            assignedById: job.responsibleId,
        };
        fields_.setUf(fields, 'PRES_PLAN_DATE', job.planDeadline);
        fields_.setUf(fields, 'PRES_RESPONSIBLE', job.responsibleId);
        fields_.setUf(fields, 'PRES_PLAN_RESPONSIBLE', job.planResponsibleId);
        fields_.setUf(fields, 'PRES_PLAN_COMMENT', job.planComment);
        fields_.setUf(
            fields,
            'PRES_COMMENTS',
            // Запись ленты — одна строка (multiple-поле, см.
            // toMultiFieldEntryText).
            job.planComment
                ? [toMultiFieldEntryText(`${now} План: ${job.planComment}`)]
                : null,
        );
        fields_.setUf(fields, 'PRES_NEXT_CALL_DATE', job.planDeadline);
        links.applyLinks(fields);
        links.applyParents(fields);
        links.applyClient(fields);
        // Ответы анкеты ПЛАНА — последними: поля, которые заполняет сам
        // поток, к этому моменту уже стоят, и их не перезаписать.
        fields_.applyAnswers(fields, ['plan']);

        // Заявка ТМЦ по этой же ТМЦ-сделке уже ждёт согласования — план её
        // ПРОДВИГАЕТ, а не заводит второй элемент: «Сделка ОП Презентации +
        // Список Презентации = Смарт Презентации» — все состояния одной
        // презентации живут в одном элементе (решение владельца 02.11.2026).
        const request = job.tmcDealId
            ? await this.lookup.findOpenRequest(info, job.tmcDealId)
            : null;
        if (request) return this.promoteRequest(run, request, fields);

        const elementId = await this.add(run, fields);
        this.logger.log(
            `[presentation-flow] ${job.domain}: план → элемент ${elementId ?? '?'} ` +
                `(op=${job.operationId ?? '-'})`,
        );
        return { action: 'created', elementId };
    }

    /**
     * Заявка ТМЦ на презентацию → элемент в «Заявка на презентацию».
     *
     * Ждёт согласования руководителя; после утверждения план презентации
     * менеджера ОП продвинет ЭТОТ элемент в «Запланирована»
     * ({@link createPlanned}). Ответственный элемента — ТМЦ-менеджер,
     * подавший заявку: до утверждения её ведёт он; менеджер ОП появится
     * при утверждении. Это тот же контур, что легаси вёл элементом РПА
     * «Заявка на презентацию» (поток ТМЦ, 02.11.2026).
     */
    async createRequested(
        run: PresentationFlowRun,
    ): Promise<PresentationFlowResult> {
        const { info, job, now } = run;
        const fields_ = new PresElementFieldsBuilder(run);
        const links = new PresElementLinksBuilder(run);
        const tmcManagerId = job.tmcResponsibleId || job.responsibleId;
        const fields: BxRow = {
            title: `Заявка на презентацию: ${job.planName || job.planDeadline || now}`,
            stageId: presStageId(info, 'pres_new'),
            assignedById: tmcManagerId,
        };
        fields_.setUf(fields, 'PRES_IS_OUR_REQUEST', 'Y');
        fields_.setUf(fields, 'PRES_TMC_RESPONSIBLE', tmcManagerId);
        fields_.setUf(fields, 'PRES_OWNER', job.ownerId);
        // Дата, на которую ТМЦ просит презентацию: план утверждения её
        // перепишет на согласованную.
        fields_.setUf(fields, 'PRES_PLAN_DATE', job.planDeadline);
        fields_.setUf(fields, 'PRES_NEXT_CALL_DATE', job.planDeadline);
        const requestEntry = toMultiFieldEntryText(
            job.requestComment
                ? `${now} ТМЦ: ${job.requestComment}`
                : `${now} ТМЦ: заявка на презентацию`,
        );
        fields_.setUf(fields, 'PRES_REQUEST_COMMENT', [requestEntry]);
        fields_.setUf(fields, 'PRES_COMMENTS', [requestEntry]);
        links.applyLinks(fields);
        links.applyParents(fields);
        links.applyClient(fields);

        // Повторный план по той же сделке ТМЦ — та же заявка с новой датой.
        const waiting = job.tmcDealId
            ? await this.lookup.findOpenRequest(info, job.tmcDealId)
            : null;
        if (waiting) {
            return this.updateRequest(run, waiting, fields, requestEntry);
        }

        const elementId = await this.add(run, fields);
        this.logger.log(
            `[presentation-flow] ${job.domain}: заявка ТМЦ → элемент ` +
                `${elementId ?? '?'} (op=${job.operationId ?? '-'})`,
        );
        return { action: 'requested', elementId };
    }

    /**
     * Ждущая заявка ТМЦ получает новую дату и комментарий. Название и стадия
     * остаются: по названию её ищут, а согласование могло уже начаться.
     */
    private async updateRequest(
        run: PresentationFlowRun,
        waiting: BxRow,
        requestFields: BxRow,
        entry: string,
    ): Promise<PresentationFlowResult> {
        const { info, job } = run;
        const fields_ = new PresElementFieldsBuilder(run);
        const { title: _title, stageId: _stageId, ...fields } = requestFields;
        void _title;
        void _stageId;
        fields_.setUf(
            fields,
            'PRES_COMMENTS',
            [entry, ...fields_.previousComments(waiting)].slice(
                0,
                COMMENTS_LIMIT,
            ),
        );
        await this.bitrix.item.update(
            Number(waiting.id),
            String(info.entityTypeId) as never,
            fields as never,
        );
        this.logger.log(
            `[presentation-flow] ${job.domain}: ждущая заявка ТМЦ ` +
                `${String(waiting.id)} изменена (op=${job.operationId ?? '-'})`,
        );
        return { action: 'requested', elementId: Number(waiting.id) || null };
    }

    /**
     * Ждущая заявка ТМЦ → «Запланирована»: поля плана ложатся поверх заявки,
     * заголовок заявки остаётся (по нему её искали в списке), в ленту
     * комментариев встаёт отметка об утверждении, лента заявки сохраняется.
     */
    private async promoteRequest(
        run: PresentationFlowRun,
        request: BxRow,
        planFields: BxRow,
    ): Promise<PresentationFlowResult> {
        const { info, job, now } = run;
        const fields_ = new PresElementFieldsBuilder(run);
        const { title: _title, ...fields } = planFields;
        void _title;
        fields_.setUf(fields, 'PRES_APPROVE_DATE', now);
        const commentsKey = fields_.ufKey('PRES_COMMENTS');
        if (commentsKey) {
            const planEntries = Array.isArray(fields[commentsKey])
                ? (fields[commentsKey] as unknown[]).map(String)
                : [];
            fields[commentsKey] = [
                toMultiFieldEntryText(
                    `${now} Заявка утверждена: презентация запланирована`,
                ),
                ...planEntries,
                ...fields_.previousComments(request),
            ].slice(0, COMMENTS_LIMIT);
        }

        await this.bitrix.item.update(
            Number(request.id),
            String(info.entityTypeId) as never,
            fields as never,
        );
        this.logger.log(
            `[presentation-flow] ${job.domain}: план → заявка ТМЦ ` +
                `${String(request.id)} продвинута в «Запланирована» ` +
                `(op=${job.operationId ?? '-'})`,
        );
        return { action: 'promoted', elementId: Number(request.id) || null };
    }

    /**
     * Отчёт по презентации → закрыть (или перенести) открытый элемент;
     * плана не было — создать спонтанный сразу с исходом.
     */
    async closeReported(
        run: PresentationFlowRun,
    ): Promise<PresentationFlowResult> {
        const { info, job, now } = run;
        const fields_ = new PresElementFieldsBuilder(run);
        const links = new PresElementLinksBuilder(run);
        const outcome = job.outcome ?? PRESENTATION_OUTCOME.done;
        const isMove = isPresentationMoveOutcome(outcome);
        /*
         * Чьи ответы анкеты унесёт элемент. На ПЕРЕНОСЕ — обе анкеты:
         * план-джоба у такого отчёта нет вовсе (он завёл бы второй
         * открытый элемент), а анкету плана фрейм показал — активный
         * план и есть перенос. Новым планом стал этот самый элемент,
         * значит ответы плана принадлежат ему; раньше они тихо
         * пропадали на фильтре по назначению (находка ревью).
         */
        const answerPurposes: readonly QuestionnaireAnswerPurpose[] = isMove
            ? ['report', 'plan']
            : ['report'];
        const targetStage = presStageForOutcome(info, outcome, job.isResult);
        // Целевой стадии нет на портале (смарт установлен не полностью) —
        // отчёт менеджера терять нельзя: пишем всё остальное без смены
        // стадии, а не молча шлём `stageId: undefined`.
        if (!targetStage) {
            this.logger.warn(
                `[presentation-flow] ${job.domain}: стадия исхода ` +
                    `«${outcome}» не найдена на портале — отчёт записан ` +
                    'без смены стадии',
            );
        }
        const reportEntry = toMultiFieldEntryText(
            job.reportComment
                ? `${now} Отчёт: ${job.reportComment}`
                : `${now} Отчёт: ${this.outcomeLabel(outcome, job.isResult)}`,
        );

        // Спонтанная презентация НЕ закрывает чужой открытый элемент: она
        // фиксирует новую презентацию (так же ведёт себя unplanned
        // pres-сделка — её создают, а запланированную не трогают).
        const open = job.isSpontaneous
            ? null
            : await this.lookup.findOpenElement(info, job);

        if (open) {
            const previous = fields_.previousComments(open);
            const fields: BxRow = targetStage ? { stageId: targetStage } : {};
            fields_.setUf(fields, 'PRES_REPORT_COMMENT', job.reportComment);
            fields_.setUf(
                fields,
                'PRES_COMMENTS',
                [reportEntry, ...previous].slice(0, COMMENTS_LIMIT),
            );
            fields_.setEnum(
                fields,
                'PRES_RESULT',
                presentationResultCode(outcome, job.isResult),
            );

            if (isMove) {
                // Перенос: презентация не состоялась, но живёт дальше —
                // ни даты проведения, ни анкеты, только счётчик и даты.
                fields_.setUf(
                    fields,
                    'PRES_MOVE_COUNT',
                    this.moveCount(fields_, open) + 1,
                );
                // Два РАЗНЫХ факта: КОГДА перенесли (сейчас) и НА КОГДА
                // перенесли (новый дедлайн) — легаси-список хранил только
                // второе и терял отчёт «когда переносили».
                fields_.setUf(fields, 'PRES_MOVE_DATE', now);
                fields_.setUf(fields, 'PRES_NEXT_CALL_DATE', job.planDeadline);
            } else {
                fields_.setUf(fields, 'PRES_DONE_DATE', now);
                fields_.setUf(fields, 'PRES_LAST_CALL_DATE', now);
                fields_.setUf(fields, 'PRES_RESPONSIBLE', job.responsibleId);
                fields_.applyFailReason(fields);
                fields_.applySurvey(fields);
            }
            /*
             * Ответы анкеты ОТЧЁТА — и на переносе тоже, в отличие от
             * снимка «5К»/«Хвост». Перенос это тоже отчёт менеджера: он
             * рассказал, что выяснил, а элемент остаётся открытым, и
             * ответы в нём честны. Снимок же фиксирует состояние клиента
             * на момент ЗАВЕРШЁННОЙ презентации — её ещё не было.
             */
            fields_.applyAnswers(fields, answerPurposes);

            await this.bitrix.item.update(
                Number(open.id),
                String(info.entityTypeId) as never,
                fields as never,
            );
            this.logger.log(
                `[presentation-flow] ${job.domain}: отчёт → элемент ` +
                    `${String(open.id)} ` +
                    `${isMove ? 'перенесён' : 'закрыт'} (${outcome})`,
            );
            return {
                action: isMove ? 'moved' : 'closed',
                elementId: Number(open.id) || null,
            };
        }

        // Отменённую презентацию фиксировать нечем: спонтанный элемент
        // означал бы проведённую презентацию, а её не было.
        if (job.isCanceled) {
            this.logger.log(
                `[presentation-flow] ${job.domain}: отменённая презентация — ` +
                    'открытого элемента нет, новый не создаём',
            );
            return { action: 'skipped', elementId: null };
        }

        // Спонтанная (или потерявшая план) презентация: фиксируем факт сразу
        // в исходной стадии — как unplanned pres-сделка основного flow.
        const fields: BxRow = {
            title: `Презентация (незапланированная): ${now}`,
            ...(targetStage ? { stageId: targetStage } : {}),
            assignedById: job.responsibleId,
        };
        fields_.setUf(fields, 'PRES_IS_SPONTANEOUS', 'Y');
        fields_.setUf(fields, 'PRES_RESPONSIBLE', job.responsibleId);
        fields_.setUf(fields, 'PRES_REPORT_COMMENT', job.reportComment);
        fields_.setUf(fields, 'PRES_COMMENTS', [reportEntry]);
        fields_.setEnum(
            fields,
            'PRES_RESULT',
            presentationResultCode(outcome, job.isResult),
        );
        if (isMove) {
            // Перенос без плана — редкость (план потеряли), но элемент обязан
            // остаться открытым, иначе следующий отчёт заведёт ещё один.
            fields_.setUf(fields, 'PRES_MOVE_DATE', now);
            fields_.setUf(fields, 'PRES_NEXT_CALL_DATE', job.planDeadline);
        } else {
            fields_.setUf(fields, 'PRES_DONE_DATE', now);
            fields_.setUf(fields, 'PRES_LAST_CALL_DATE', now);
            fields_.applyFailReason(fields);
            fields_.applySurvey(fields);
        }
        links.applyLinks(fields);
        links.applyParents(fields);
        links.applyClient(fields);
        // Спонтанная презентация — тот самый «unplanned», ради которого
        // владелец и просил анкеты: элемента раньше не существовало, он
        // рождается прямо здесь и сразу с ответами.
        fields_.applyAnswers(fields, answerPurposes);

        const elementId = await this.add(run, fields);
        this.logger.log(
            `[presentation-flow] ${job.domain}: спонтанная презентация → элемент ${elementId ?? '?'}`,
        );
        return { action: 'spontaneous', elementId };
    }

    /** Человекочитаемый исход для ленты комментариев. */
    private outcomeLabel(
        outcome: PresentationOutcome,
        isResult: boolean,
    ): string {
        if (outcome === PRESENTATION_OUTCOME.expired) return 'перенесена';
        if (outcome === PRESENTATION_OUTCOME.fail) {
            return isResult ? 'отказ после презентации' : 'не состоялась';
        }
        if (outcome === PRESENTATION_OUTCOME.noresult) return 'не состоялась';
        return 'проведена';
    }

    /** Текущее число переносов элемента (пусто/мусор → 0). */
    private moveCount(fields_: PresElementFieldsBuilder, open: BxRow): number {
        const key = fields_.ufKey('PRES_MOVE_COUNT');
        const value = key ? Number(open[key]) : 0;
        return Number.isFinite(value) && value > 0 ? value : 0;
    }

    /** Новый элемент + обратная ссылка op_presentations (если создан). */
    private async add(
        run: PresentationFlowRun,
        fields: BxRow,
    ): Promise<number | null> {
        const response = await this.bitrix.item.add(
            String(run.info.entityTypeId),
            fields as never,
        );
        const elementId = itemIdOf(response);
        if (elementId) {
            await this.backlink.appendOpPresentations(
                run.info,
                run.job,
                elementId,
            );
        }
        return elementId;
    }
}
