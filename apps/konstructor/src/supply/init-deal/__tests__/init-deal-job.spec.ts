import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import {
    buildInitDealJobDto,
    dispatchInitDealJob,
    INIT_DEAL_JOB_OPTIONS,
    initDealJobId,
    parseInitDealDocumentId,
} from '../lib/init-deal-job';

const DOMAIN = 'test.bitrix24.ru';
const REF = { typeId: 9, itemId: 42 };

function dispatcherWith(existing: { state: string } | null) {
    const job = existing
        ? {
              getState: jest.fn(async () => Promise.resolve(existing.state)),
              remove: jest.fn(async () => Promise.resolve()),
          }
        : null;
    const queue = { getJob: jest.fn(async () => Promise.resolve(job)) };
    const dispatcher = {
        getQueue: jest.fn(() => queue),
        dispatch: jest.fn(async () => Promise.resolve({})),
    };
    return {
        dispatcher: dispatcher as unknown as QueueDispatcherService,
        raw: dispatcher,
        job,
    };
}

describe('parseInitDealDocumentId', () => {
    it('разбирает typeId:itemId робота', () => {
        expect(parseInitDealDocumentId(['rpa', 'Item', '9:42'])).toEqual(REF);
    });

    it.each([[['rpa', 'Item', '9']], [['rpa']], [undefined]])(
        'мусор — null: %j',
        documentId => {
            expect(parseInitDealDocumentId(documentId)).toBeNull();
        },
    );
});

describe('dispatchInitDealJob', () => {
    const dto = buildInitDealJobDto(DOMAIN, REF, 'supply');

    it('ставит джобу с id заявки и повторами', async () => {
        const { dispatcher, raw } = dispatcherWith(null);

        const result = await dispatchInitDealJob(dispatcher, dto);

        expect(result).toEqual({
            status: 'queued',
            jobId: initDealJobId(DOMAIN, REF),
        });
        expect(raw.dispatch).toHaveBeenCalledWith(
            QueueNames.SERVICE_DEALS,
            JobNames.SERVICE_DEAL_INIT,
            dto,
            'service-deal-init_test.bitrix24.ru_9_42',
            INIT_DEAL_JOB_OPTIONS,
        );
        expect(INIT_DEAL_JOB_OPTIONS.attempts).toBeGreaterThan(1);
    });

    it.each(['waiting', 'active', 'delayed'])(
        'джоба заявки в состоянии %s — вторую не ставит',
        async state => {
            const { dispatcher, raw } = dispatcherWith({ state });

            const result = await dispatchInitDealJob(dispatcher, dto);

            expect(result.status).toBe('already-queued');
            expect(raw.dispatch).not.toHaveBeenCalled();
        },
    );

    it('упавшая джоба с тем же id удаляется перед новой постановкой', async () => {
        const { dispatcher, raw, job } = dispatcherWith({ state: 'failed' });

        const result = await dispatchInitDealJob(dispatcher, dto);

        expect(result.status).toBe('queued');
        expect(job?.remove).toHaveBeenCalledTimes(1);
        expect(raw.dispatch).toHaveBeenCalledTimes(1);
    });

    it('тело джобы подстраховки повторяет тело робота', () => {
        expect(dto).toEqual({
            auth: { domain: DOMAIN },
            document_id: [
                'rpa',
                'Bitrix\\Rpa\\Integration\\Bizproc\\Document\\Item',
                '9:42',
            ],
            flow: 'supply',
        });
        expect(buildInitDealJobDto(DOMAIN, REF, null)).not.toHaveProperty(
            'flow',
        );
    });
});
