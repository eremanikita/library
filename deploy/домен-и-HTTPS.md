# Домен и HTTPS: запуск «Читальни» на публичном сервере

Гайд для VPS (любой хостинг: Timeweb, Selectel, Hetzner, …) с Ubuntu 22/24.
Стек: `ai + web + nginx + certbot` — [docker-compose.prod.yml](../docker-compose.prod.yml).

Схема: **домен → A-запись → IP сервера → nginx (80/443) → контейнеры web/ai**.
ИИ-сервис наружу не публикуется — только внутри docker-сети.

## 1. Сервер

```bash
ssh root@IP
apt update && apt install -y docker.io docker-compose-vfs git curl ufw
# (или Docker из оф. репозитория: docs.docker.com/engine/install/ubuntu/)

# firewall: наружу только SSH и веб
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw enable
```

Проект:
```bash
git clone https://github.com/eremanikita/library.git && cd library
# данные (на сервере нужна сеть до Project Gutenberg, ~10 минут):
npm run fetch-data && npm run seed
# либо быстрее: скопировать готовую базу со своей машины:
#   scp -r data/library.db root@IP:~/library/data/
```

Node.js на сервере нужен только ради `npm run fetch-data/seed` (Node 22+,
например через `curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs`).
Сам сайт Node на хосте не требует — он в контейнере.

## 2. Домен

Купите домен у любого регистратора. В панели DNS добавьте **A-записи**:

| Имя | Тип | Значение        | TTL  |
|-----|-----|-----------------|------|
| `@` | A   | `IP.ВАШЕГО.СЕРВЕРА` | 3600 |
| `www` | A | `IP.ВАШЕГО.СЕРВЕРА` | 3600 |

Проверка (занимает минуты—часы):
```bash
dig +short ваш-домен.ru        # должно вернуть IP сервера
```

## 3. Сертификат (Let's Encrypt, бесплатно)

Замените домен в **двух местах** `deploy/nginx/prod.conf`:
строки `server_name chitalnya.example;` (блок 80 и блок 443) и три строки
путей `ssl_certificate*` (`live/chitalnya.example/…`).

Первое получение сертификата — certbot в режиме standalone (порт 80 должен
быть свободен, nginx ещё не запущен):
```bash
mkdir -p deploy/certbot/{conf,www}
docker run --rm -p 80:80 -v ./deploy/certbot/conf:/etc/letsencrypt \
  certbot/certbot certonly --standalone -d ваш-домен.ru \
  --agree-tos -m ваш@email.ru --no-eff-email
```

## 4. Запуск

```bash
docker compose -f docker-compose.prod.yml up -d --build
docker compose -f docker-compose.prod.yml ps     # все Up, nginx — healthy
```

Проверки:
```bash
curl -I https://ваш-домен.ru/                     # 200, Strict-Transport-Security
curl -I http://ваш-домен.ru/                      # 301 → https
curl https://ваш-домен.ru/api/books?limit=1       # JSON с total: 85
```

Сертификат продлевается сам (сервис `certbot` в compose проверяет раз в 12 ч,
Let's Encrypt выдаёт на 90 дней; после renew nginx подхватит файлы после
`docker compose -f docker-compose.prod.yml restart nginx` — можно повесить
на cron раз в месяц: `0 3 1 * * cd /root/library && docker compose -f docker-compose.prod.yml restart nginx`).

## 5. Эксплуатация

- **Обновление кода**: `git pull && docker compose -f docker-compose.prod.yml up -d --build` —
  кэш БД и модель в volume сохранятся.
- **Логи**: `docker compose -f docker-compose.prod.yml logs -f web`.
- **Бэкап**: `data/library.db` + `deploy/certbot/` — этого достаточно для
  полного восстановления на новом сервере.
- Rate limit ИИ уже включён (30 запросов/мин на IP, с учётом `X-Forwarded-For`
  за nginx — клиентский IP определяется верно).
- Ресурсы: VPS на 2 vCPU / 4 ГБ достаточно (модель ~1.3 ГБ RAM + Next.js).

## Альтернатива без «настоящего» сервера

- **Cloudflare Tunnel** (`cloudflared`): работает даже с домашнего сервера за
  NAT и без публичного IP, HTTPS получается автоматически, домен можно
  купить у того же Cloudflare. Трафик: `домен → tunnel → localhost:8080`
  (запускайте обычный `docker compose up -d` и направьте tunnel на
  `http://localhost:8080`).
- **Домашний сервер + DDNS**: DynDNS/DuckDNS + проброс 80/443 на роутере —
  но некоторые провайдеры блокируют входящие 80/443, тогда только tunnel.

## Что сознательно не выносим наружу

- `ai:8001` — эндпоинт `/embed` без аутентификации; публикуется только
  внутрь docker-сети (`expose`, не `ports`).
- SQLite-файл и `data/texts/` — доступны только контейнеру web.
