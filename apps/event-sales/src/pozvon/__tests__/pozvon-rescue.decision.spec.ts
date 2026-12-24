import dayjs from 'dayjs';
import { decidePozvonRescue } from '../lib/pozvon-rescue.decision';

const NOW = dayjs('2026-12-23T12:00:00Z');
const ago = (minutes: number) => NOW.subtract(minutes, 'minute');
const decide = (over: Partial<Parameters<typeof decidePozvonRescue>[0]>) =>
    decidePozvonRescue({
        queuedAt: ago(30),
        awaitingQueue: false,
        alreadyResent: false,
        now: NOW,
        ...over,
    });

describe('decidePozvonRescue', () => {
    it('метка висит дольше 15 минут — досылаем', () => {
        expect(decide({})).toEqual({ resend: true, reason: 'stuck' });
    });

    it('запуск ждёт очереди — не досылаем, даже если метка старая', () => {
        expect(decide({ awaitingQueue: true, queuedAt: ago(60) }).reason).toBe(
            'awaiting-queue',
        );
    });

    it('метка свежая — прозвон, вероятно, ещё идёт', () => {
        expect(decide({ queuedAt: ago(5) }).reason).toBe('fresh');
    });

    it('метка старше трёх суток — не досылаем, это давний сбой', () => {
        expect(decide({ queuedAt: ago(73 * 60) }).reason).toBe('too-old');
    });

    it('по метке уже досылали — второй раз не досылаем', () => {
        expect(decide({ alreadyResent: true })).toEqual({
            resend: false,
            reason: 'already-resent',
        });
    });

    it('метка не читается — не досылаем', () => {
        expect(decide({ queuedAt: null }).reason).toBe('unreadable');
    });
});
