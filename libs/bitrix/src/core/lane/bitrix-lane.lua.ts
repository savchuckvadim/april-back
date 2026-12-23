/**
 * Скрипты места фона портала. Каждый — одна атомарная операция в Redis:
 * несколько приложений и процессов не разойдутся во мнении, чьё место.
 *
 * Время («сейчас») передаёт вызывающий, как у ограничителя; порядок
 * очереди от часов не зависит — номер прихода выдаёт INCR.
 */

/**
 * Попытка фона занять место.
 * KEYS: slot, interactive, queue, alive, seq.
 * ARGV: сейчас (мс), токен, аренда (мс), живость ждущего (мс), срок ключей (мс).
 * Ответ: taken | queued | interactive | busy.
 */
export const TAKE_SLOT_LUA = `
local slot, interactive, queue, alive, seq = KEYS[1], KEYS[2], KEYS[3], KEYS[4], KEYS[5]
local now = tonumber(ARGV[1])
local token = ARGV[2]
local lease = tonumber(ARGV[3])
local waiterTtl = tonumber(ARGV[4])
local keyTtl = tonumber(ARGV[5])

if not redis.call('ZSCORE', queue, token) then
    redis.call('ZADD', queue, redis.call('INCR', seq), token)
end
redis.call('ZADD', alive, now + waiterTtl, token)
redis.call('PEXPIRE', queue, keyTtl)
redis.call('PEXPIRE', alive, keyTtl)
redis.call('PEXPIRE', seq, keyTtl)

local dead = redis.call('ZRANGEBYSCORE', alive, '-inf', now)
for _, member in ipairs(dead) do
    redis.call('ZREM', queue, member)
    redis.call('ZREM', alive, member)
end

local head = false
for _ = 1, 100 do
    local first = redis.call('ZRANGE', queue, 0, 0)[1]
    if not first then break end
    if redis.call('ZSCORE', alive, first) then
        head = first
        break
    end
    redis.call('ZREM', queue, first)
end
if head ~= token then return 'queued' end

redis.call('ZREMRANGEBYSCORE', interactive, '-inf', now)
if redis.call('ZCARD', interactive) > 0 then return 'interactive' end

if not redis.call('SET', slot, token, 'PX', lease, 'NX') then return 'busy' end
redis.call('ZREM', queue, token)
redis.call('ZREM', alive, token)
return 'taken'
`;

/**
 * Освободить только СВОЁ место: чужое свежее не тронуть.
 * KEYS: slot. ARGV: токен. Ответ: 1 — снято, 0 — место уже не наше.
 */
export const RELEASE_SLOT_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
end
return 0
`;

/** Выйти из очереди. KEYS: queue, alive. ARGV: токен. */
export const LEAVE_QUEUE_LUA = `
redis.call('ZREM', KEYS[1], ARGV[1])
redis.call('ZREM', KEYS[2], ARGV[1])
return 1
`;

/**
 * Отметить запрос человека в полёте. Ключ живёт не меньше самой долгой
 * отметки: короткая новая не обрезает срок длинной старой.
 * KEYS: interactive. ARGV: сейчас (мс), токен, срок отметки (мс).
 */
export const MARK_INTERACTIVE_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local lease = tonumber(ARGV[3])
redis.call('ZREMRANGEBYSCORE', key, '-inf', now)
redis.call('ZADD', key, now + lease, ARGV[2])
if redis.call('PTTL', key) < lease then
    redis.call('PEXPIRE', key, lease)
end
return 1
`;

/** Снять отметку запроса человека. KEYS: interactive. ARGV: токен. */
export const UNMARK_INTERACTIVE_LUA = `
redis.call('ZREM', KEYS[1], ARGV[1])
return 1
`;
