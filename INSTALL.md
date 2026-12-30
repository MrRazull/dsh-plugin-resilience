# Установка и настройка dsh-plugin-resilience

## 1. Установка готового пакета

[Скачайте dsh-plugin-resilience-0.2.1.tgz](https://github.com/MrRazull/dsh-plugin-resilience/releases/download/v0.2.1/dsh-plugin-resilience-0.2.1.tgz) и откройте PowerShell в папке загрузки. Сохраните пакет в постоянной папке без символа `+` в пути. Команды ниже используют профиль `web`.

```powershell
$packageDir = Join-Path $env:USERPROFILE ".dsh\packages"
New-Item -ItemType Directory -Path $packageDir -Force | Out-Null
Copy-Item .\dsh-plugin-resilience-0.2.1.tgz $packageDir -Force
```

**Только при обновлении** сохраните копию настроек профиля и удалите предыдущую версию командой `dsh plugin --profile web remove dsh-plugin-resilience`. При первой установке пропустите удаление.

В том же окне PowerShell добавьте пакет и перезапустите DSH.

```powershell
dsh plugin --profile web add "$packageDir\dsh-plugin-resilience-0.2.1.tgz"
```

После обычной установки код лежит внутри
`%USERPROFILE%\.dsh\profiles\web\node_modules` и не зависит от исходной папки.
В `package.json` профиля остаётся ссылка только на архив в `.dsh\packages`.
Профиль `web` можно заменить на имя другого профиля DSH.

## 2. Настройка через DSH Settings

После установки и перезапуска откройте `Settings → Resilience`. Изменения
сохраняются штатным settings-механизмом DSH и применяются сразу. Кнопка
«Сбросить к YAML» возвращает базовые значения профиля.

## 3. Базовая настройка рабочего профиля

Откройте файл:

`%USERPROFILE%\.dsh\profiles\web\cordis.patch.yml`

Добавьте или отредактируйте блоки из примера ниже. Если блок с таким `id` уже
есть, не создавайте второй — измените существующий.

```yaml
# Устойчивость запросов к LLM.
- id: llm-resilience
  config:
    rateLimit:
      enabled: true          # Включить локальную очередь запросов.
      requestsPerMinute: 12  # Среднее число новых запросов в минуту.
      burst: 2               # Разрешённый короткий всплеск после простоя.
      maxConcurrent: 2       # Максимум одновременных запросов.
      scope: provider        # provider или global.
    retry:
      enabled: true          # Включить автоматические повторы.
      maxRetries: 6          # Повторы после первой попытки.
      initialDelayMs: 5000   # Первая пауза: 5 секунд.
      maxDelayMs: 60000      # Максимальная пауза: 60 секунд.
      jitterRatio: 0.15      # Случайное отклонение паузы ±15%.
      respectRetryAfter: true # Уважать Retry-After от провайдера.
    search:
      enabled: true
      providerId: resilience-bing
      endpoint: https://www.bing.com/search
      timeoutMs: 30000       # Таймаут поиска: 30 секунд.

# Подключение поиска и безопасного чтения веб-страниц к агенту DSH.
- id: web
  config:
    searchProvider: resilience-bing
    fetchProvider: http
```

Все параметры подробно разобраны в `README.md`.

## 4. Перезапуск

Остановите запущенный экземпляр DSH и запустите профиль `web` снова привычной
для вашей установки командой. Изменения YAML применяются только после
перезапуска процесса.

## 5. Проверка

Проверьте три сценария:

1. Отправьте обычный запрос модели — он должен выполниться как раньше.
2. Введите `/retry` — последний текстовый запрос должен отправиться ещё раз.
   Под полем ввода также должна быть кнопка «Повторить»; во время активного
   хода она меняется на «Прервать и повторить».
3. Напишите: `Найди в интернете официальный сайт DSH и приведи ссылку.`

При временной ошибке `429 "model ... is overloaded"` DSH должен подождать и
повторить запрос автоматически в пределах `maxRetries`.

4. Откройте `Settings → Resilience`, измените RPM, сохраните и снова откройте
   страницу: значение должно сохраниться.

## 6. Быстрые профили

Для нестабильной или строго ограниченной модели:

```yaml
rateLimit:
  enabled: true
  requestsPerMinute: 6
  burst: 1
  maxConcurrent: 1
  scope: provider
retry:
  enabled: true
  maxRetries: 8
  initialDelayMs: 10000
  maxDelayMs: 120000
  jitterRatio: 0.20
  respectRetryAfter: true
```

Для более быстрого провайдера:

```yaml
rateLimit:
  enabled: true
  requestsPerMinute: 30
  burst: 4
  maxConcurrent: 4
  scope: provider
retry:
  enabled: true
  maxRetries: 3
  initialDelayMs: 2000
  maxDelayMs: 30000
  jitterRatio: 0.10
  respectRetryAfter: true
```

Не повышайте значения только ради скорости: реальные лимиты и стоимость
зависят от провайдера модели.

## Установка из исходников

```powershell
npm install --ignore-scripts --no-audit --no-fund --legacy-peer-deps
npm run build:client
npm test
dsh plugin --profile web add .
```
