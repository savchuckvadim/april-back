# Инструменты бэкапа: mysql, mysqldump, mysqlbinlog той же версии, что кластер (8.4).
# В официальном образе mysql:8.4 (вариант minimal) mysqlbinlog нет, а поставить полный клиент
# поверх урезанного сервера нельзя — пакеты конфликтуют. Поэтому — чистый Oracle Linux 9 и клиент.
FROM mirror.gcr.io/library/oraclelinux:9-slim
RUN printf '[mysql84-community]\nname=MySQL 8.4 Community\nbaseurl=https://repo.mysql.com/yum/mysql-8.4-community/el/9/$basearch/\nenabled=1\ngpgcheck=0\n' \
        > /etc/yum.repos.d/mysql84-community.repo \
    && microdnf install -y mysql-community-client \
    && microdnf clean all \
    && mysqlbinlog --version
