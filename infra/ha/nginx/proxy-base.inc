# Общий набор proxy_* для всех сайтов (одно место правды). Подключается строкой
#   include /opt/april/nginx/proxy.inc;
# Кладётся install.sh в /opt/april/nginx. Здесь только то, что не зависит от группы серверов;
# повторы на соседей — в proxy.inc, а проверка готовности (мимо группы) берёт только этот файл.
proxy_http_version 1.1;
proxy_set_header Host $host;
proxy_set_header X-Real-IP $remote_addr;
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Forwarded-Proto $scheme;
proxy_set_header X-Forwarded-Host $host;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection $connection_upgrade;
proxy_connect_timeout 2s;
