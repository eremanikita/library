# Nginx «Читальни»: reverse proxy к web + кэш обложек и статики.
# Конфиг печётся в образ (вместо bind-монтирования файла): стек самодостаточен
# и одинаково работает на любой машине и на удалённом docker-демоне.
FROM nginx:1.27-alpine
COPY default.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
