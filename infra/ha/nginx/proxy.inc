# Общий набор для трафика через группу april_p<порт>: основа + повтор запроса у соседа,
# если свой сервер не ответил (приложение перезапускается или упало) или вернул 502/503.
include /opt/april/nginx/proxy-base.inc;
proxy_next_upstream error timeout http_502 http_503;
proxy_next_upstream_tries 3;
