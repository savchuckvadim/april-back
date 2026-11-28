import { Injectable, Logger } from '@nestjs/common';
import { prepareOfferPdfFonts } from '@app/konstructor/offer-pdf/fonts/offer-pdf-fonts';
import {
    renderPdfWithLayout,
    type LayoutNode,
} from '@app/konstructor/offer-pdf/lib/pdf-layout';
import type { SupplyReportPdfModel } from '../model/supply-report-pdf.model';
import { renderSupplyReportPdf } from '../supply-report-pdf.template';

export interface SupplyReportPdfRenderResult {
    buffer: Buffer;
    /** Время рендера в мс */
    durationMs: number;
    /** Дерево раскладки: для аудита и отладки */
    layout: LayoutNode;
}

/**
 * Модель отчёта → PDF. Без диска и ссылок: чистый рендер тем же движком
 * (@react-pdf/renderer, шрифты и метрики), что и PDF-КП и счёт. Шапки и
 * подвала КП у отчёта нет, поэтому одного прохода хватает.
 */
@Injectable()
export class SupplyReportPdfRenderService {
    private readonly logger = new Logger(SupplyReportPdfRenderService.name);

    async render(
        model: SupplyReportPdfModel,
    ): Promise<SupplyReportPdfRenderResult> {
        await prepareOfferPdfFonts();
        const started = performance.now();
        const rendered = await renderPdfWithLayout(
            renderSupplyReportPdf(model),
        );
        const durationMs = Math.round(performance.now() - started);
        this.logger.log(
            `Отчёт о поставке «${model.styleCode}»: ${rendered.buffer.length} байт за ${durationMs} мс`,
        );
        return {
            buffer: rendered.buffer,
            durationMs,
            layout: rendered.layout,
        };
    }
}
