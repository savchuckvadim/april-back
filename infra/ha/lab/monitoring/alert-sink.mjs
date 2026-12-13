// Приёмник тревог Grafana для лаборатории — вместо Telegram. Печатает в журнал контейнера тот же
// текст, что на проде уйдёт в Telegram (формат — libs/telegram/src/grafana-alert), плюс длительность
// у завершившихся тревог. lab.sh показывает эти строки в итоге тестов.
//
//   ℹ️  событие (kind=event, например смена главного)
//   🔥  отказ начался      ✅  отказ закончился (длилось …)
import http from 'node:http';

const TZ = 'Europe/Moscow';
const time = (iso) =>
    new Date(iso ?? Date.now()).toLocaleTimeString('ru-RU', { timeZone: TZ, hour12: false });

// Grafana проверяет правила раз в 10 с — длительность точна до этого шага
function duration(startsAt, endsAt) {
    const sec = Math.round((Date.parse(endsAt) - Date.parse(startsAt)) / 1000);
    if (!Number.isFinite(sec) || sec < 0) return '';
    return sec < 60 ? `${sec} с` : `${Math.floor(sec / 60)} мин ${sec % 60} с`;
}

function line(alert) {
    const resolved = alert.status === 'resolved';
    const mark = resolved ? '✅' : alert.labels?.kind === 'event' ? 'ℹ️' : '🔥';
    const name = alert.labels?.alertname ?? 'Тревога';
    const summary = alert.annotations?.summary;
    const tail = resolved ? ` (длилось ~${duration(alert.startsAt, alert.endsAt)}, с ${time(alert.startsAt)})` : '';
    return `${mark} ${name}${summary ? ` — ${summary}` : ''}${tail}`;
}

http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
        try {
            const batch = JSON.parse(body);
            for (const alert of batch.alerts ?? []) console.log(`[${time()}] ${line(alert)}`);
        } catch (error) {
            console.log(`[${time()}] не разобрал тревогу: ${error.message}`);
        }
        res.writeHead(200).end('ok');
    });
}).listen(8080, () => console.log(`[${time()}] приёмник тревог слушает :8080`));
