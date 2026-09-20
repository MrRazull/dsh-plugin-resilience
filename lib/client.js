// Сгенерировано scripts/build-client.mjs из src/client.js. Не редактируйте вручную.
window.__ModuleLoader__.load({ id: 'dsh-plugin-resilience', factory: (require) => {
  const module = { exports: {} };
  const exports = module.exports;
const React = require('react');

const inject = [
  'commandUi',
  'sessions',
  'uiConversation',
  'conversation',
  'slots',
  'settingsScope',
];

const SETTINGS_NAMESPACE = 'dsh-resilience';

function lastUserText(ctx, sessionId) {
  const snapshot = ctx.uiConversation.binding(sessionId).target('chat').getSnapshot();
  const nodes = snapshot?.legacy?.nodes ?? [];
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const node = nodes[index];
    if (node.kind !== 'user') continue;
    const text = node.content
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
      .trim();
    return {
      text,
      omittedAttachments: node.content.some((block) => block.type === 'image' || block.type === 'file'),
    };
  }
  return undefined;
}

async function repeatLast(ctx, sessionId, force = false) {
  const scope = ctx.sessions.scope(sessionId);
  if (scope === undefined) return;
  const last = lastUserText(ctx, sessionId);
  const input = scope.conversation.input.for(scope);
  if (!last || !last.text) {
    input.notify('error', 'Нет текстового запроса для повтора.');
    return;
  }
  if (last.omittedAttachments) {
    input.notify('info', 'Повторён текст последнего запроса; вложения нужно прикрепить заново.');
  }
  try {
    // При принудительном повторе прерываем активный ход, включая ожидание
    // автоматического ретрая. Очередь других сообщений DSH сохраняет.
    if (force && ctx.sessions.list.getSnapshot().byId[sessionId]?.running) {
      await scope.conversation.cancel();
    }
    await scope.conversation.send(last.text);
  } catch (error) {
    input.notify('error', error instanceof Error ? error.message : String(error));
  }
}

function RetryButton({ sessionId, repeat, sessions }) {
  const list = React.useSyncExternalStore(
    (listener) => sessions.list.subscribe(listener),
    () => sessions.list.getSnapshot(),
    () => sessions.list.getSnapshot(),
  );
  const running = !!list.byId[sessionId]?.running;
  const [pending, setPending] = React.useState(false);
  return React.createElement('button', {
    type: 'button',
    title: running
      ? 'Остановить текущий ход и повторить последний текстовый запрос сейчас'
      : 'Повторить последний текстовый запрос',
    disabled: pending,
    style: {
      padding: '6px 12px',
      borderRadius: 8,
      border: '1px solid var(--dsw-border, rgba(127,127,127,.35))',
      color: 'inherit',
      background: 'var(--dsw-surface, rgba(127,127,127,.08))',
      cursor: pending ? 'wait' : 'pointer',
    },
    onClick: async () => {
      setPending(true);
      try {
        await repeat(sessionId);
      } finally {
        setPending(false);
      }
    },
  }, pending ? 'Повторяю…' : running ? 'Прервать и повторить' : 'Повторить');
}

function clone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

function updatePath(value, path, next) {
  const result = clone(value);
  let cursor = result;
  for (let index = 0; index < path.length - 1; index += 1) cursor = cursor[path[index]];
  cursor[path.at(-1)] = next;
  return result;
}

const editablePaths = [
  ['rateLimit', 'enabled'],
  ['rateLimit', 'requestsPerMinute'],
  ['rateLimit', 'burst'],
  ['rateLimit', 'maxConcurrent'],
  ['rateLimit', 'scope'],
  ['retry', 'enabled'],
  ['retry', 'maxRetries'],
  ['retry', 'initialDelayMs'],
  ['retry', 'maxDelayMs'],
  ['retry', 'jitterRatio'],
  ['retry', 'respectRetryAfter'],
  ['search', 'enabled'],
  ['search', 'timeoutMs'],
];

function valueAt(value, path) {
  return path.reduce((cursor, key) => cursor?.[key], value);
}

function validateDraft(value) {
  if (!value) return 'Настройки ещё не загружены.';
  const positive = [
    ['rateLimit.requestsPerMinute', value.rateLimit.requestsPerMinute, 1],
    ['rateLimit.burst', value.rateLimit.burst, 1],
    ['rateLimit.maxConcurrent', value.rateLimit.maxConcurrent, 1],
    ['retry.maxRetries', value.retry.maxRetries, 0],
    ['retry.initialDelayMs', value.retry.initialDelayMs, 0],
    ['retry.maxDelayMs', value.retry.maxDelayMs, 1],
    ['search.timeoutMs', value.search.timeoutMs, 1000],
  ];
  for (const [name, number, minimum] of positive) {
    if (!Number.isFinite(number) || !Number.isInteger(number) || number < minimum) {
      return `${name}: минимальное целое значение — ${minimum}.`;
    }
  }
  if (value.retry.jitterRatio < 0 || value.retry.jitterRatio > 1) {
    return 'retry.jitterRatio должен быть от 0 до 1.';
  }
  if (value.retry.initialDelayMs > value.retry.maxDelayMs) {
    return 'Первая задержка не может быть больше максимальной.';
  }
  return undefined;
}

const panelStyle = {
  display: 'grid',
  gap: 16,
  maxWidth: 760,
  paddingBottom: 24,
};
const cardStyle = {
  display: 'grid',
  gap: 12,
  padding: 16,
  border: '1px solid var(--dsw-border, rgba(127,127,127,.28))',
  borderRadius: 12,
  background: 'var(--dsw-surface, rgba(127,127,127,.05))',
};
const rowStyle = {
  display: 'grid',
  gridTemplateColumns: 'minmax(220px, 1fr) minmax(140px, 220px)',
  gap: 16,
  alignItems: 'center',
};
const inputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '8px 10px',
  borderRadius: 8,
  border: '1px solid var(--dsw-border, rgba(127,127,127,.35))',
  color: 'inherit',
  background: 'var(--dsw-input-background, transparent)',
};
const buttonStyle = {
  padding: '8px 14px',
  borderRadius: 8,
  border: '1px solid var(--dsw-border, rgba(127,127,127,.35))',
  color: 'inherit',
  background: 'var(--dsw-surface, rgba(127,127,127,.08))',
  cursor: 'pointer',
};

function NumberRow({ label, hint, value, min, max, step = 1, onChange }) {
  return React.createElement('label', { style: rowStyle },
    React.createElement('span', null,
      React.createElement('span', { style: { display: 'block', fontWeight: 600 } }, label),
      React.createElement('small', { style: { opacity: .7 } }, hint),
    ),
    React.createElement('input', {
      type: 'number', value, min, max, step, style: inputStyle,
      onChange: (event) => onChange(Number(event.target.value)),
    }),
  );
}

function ToggleRow({ label, hint, checked, onChange }) {
  return React.createElement('label', { style: rowStyle },
    React.createElement('span', null,
      React.createElement('span', { style: { display: 'block', fontWeight: 600 } }, label),
      React.createElement('small', { style: { opacity: .7 } }, hint),
    ),
    React.createElement('input', {
      type: 'checkbox', checked,
      style: { width: 20, height: 20, justifySelf: 'end' },
      onChange: (event) => onChange(event.target.checked),
    }),
  );
}

function ResilienceSettings({ settings }) {
  const snapshot = React.useSyncExternalStore(
    (listener) => settings.subscribe(listener),
    () => settings.getSnapshot(),
    () => settings.getSnapshot(),
  );
  const [draft, setDraft] = React.useState(() => clone(snapshot.value));
  const [dirty, setDirty] = React.useState(false);
  const [status, setStatus] = React.useState('');

  React.useEffect(() => {
    if (!dirty && snapshot.value) setDraft(clone(snapshot.value));
  }, [snapshot.value, dirty]);

  if (snapshot.status !== 'ready' || !draft) {
    return React.createElement('div', { style: panelStyle },
      React.createElement('h2', null, 'Resilience'),
      React.createElement('p', null, snapshot.status === 'unavailable'
        ? 'Настройки недоступны для этого подключения.'
        : 'Загрузка настроек…'),
    );
  }

  const change = (path, value) => {
    setDraft((current) => updatePath(current, path, value));
    setDirty(true);
    setStatus('');
  };
  const validation = validateDraft(draft);
  const save = async () => {
    if (validation) return setStatus(validation);
    setStatus('Сохранение…');
    try {
      await settings.mutate(editablePaths.map((path) => ({
        op: 'set', path, value: valueAt(draft, path),
      })), snapshot.revision);
      setDirty(false);
      setStatus('Сохранено. Новые значения уже применяются.');
    } catch (error) {
      setStatus(`Не удалось сохранить: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  const reset = async () => {
    setStatus('Сброс…');
    try {
      await settings.mutate(editablePaths.map((path) => ({ op: 'unset', path })), snapshot.revision);
      setDirty(false);
      setStatus('Восстановлены значения из cordis.patch.yml.');
    } catch (error) {
      setStatus(`Не удалось сбросить: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return React.createElement('div', { style: panelStyle },
    React.createElement('div', null,
      React.createElement('h2', { style: { marginBottom: 6 } }, 'Resilience'),
      React.createElement('p', { style: { margin: 0, opacity: .75 } },
        'Ограничение скорости, автоматические повторы и интернет-поиск. Изменения применяются без перезапуска DSH.'),
    ),
    React.createElement('section', { style: cardStyle },
      React.createElement('h3', { style: { margin: 0 } }, 'Скорость запросов'),
      React.createElement(ToggleRow, { label: 'Ограничитель включён', hint: 'Создаёт локальную очередь перед моделью.', checked: draft.rateLimit.enabled, onChange: (value) => change(['rateLimit', 'enabled'], value) }),
      React.createElement(NumberRow, { label: 'Запросов в минуту', hint: 'Средняя скорость для каждого провайдера.', value: draft.rateLimit.requestsPerMinute, min: 1, onChange: (value) => change(['rateLimit', 'requestsPerMinute'], value) }),
      React.createElement(NumberRow, { label: 'Burst', hint: 'Сколько запросов можно отправить сразу после простоя.', value: draft.rateLimit.burst, min: 1, onChange: (value) => change(['rateLimit', 'burst'], value) }),
      React.createElement(NumberRow, { label: 'Одновременные запросы', hint: 'Максимум параллельно выполняющихся запросов.', value: draft.rateLimit.maxConcurrent, min: 1, onChange: (value) => change(['rateLimit', 'maxConcurrent'], value) }),
      React.createElement('label', { style: rowStyle },
        React.createElement('span', null, React.createElement('span', { style: { display: 'block', fontWeight: 600 } }, 'Область лимита'), React.createElement('small', { style: { opacity: .7 } }, 'Отдельно на провайдера или один общий лимит.')),
        React.createElement('select', { value: draft.rateLimit.scope, style: inputStyle, onChange: (event) => change(['rateLimit', 'scope'], event.target.value) },
          React.createElement('option', { value: 'provider' }, 'Для каждого провайдера'),
          React.createElement('option', { value: 'global' }, 'Общий лимит')),
      ),
    ),
    React.createElement('section', { style: cardStyle },
      React.createElement('h3', { style: { margin: 0 } }, 'Автоматические повторы'),
      React.createElement(ToggleRow, { label: 'Ретраи включены', hint: 'Для 429, overloaded, 5xx и временных сетевых ошибок.', checked: draft.retry.enabled, onChange: (value) => change(['retry', 'enabled'], value) }),
      React.createElement(NumberRow, { label: 'Количество повторов', hint: 'После первой неудачной попытки.', value: draft.retry.maxRetries, min: 0, onChange: (value) => change(['retry', 'maxRetries'], value) }),
      React.createElement(NumberRow, { label: 'Первая задержка, мс', hint: 'Пауза перед первым повтором.', value: draft.retry.initialDelayMs, min: 0, onChange: (value) => change(['retry', 'initialDelayMs'], value) }),
      React.createElement(NumberRow, { label: 'Максимальная задержка, мс', hint: 'Верхний предел экспоненциальной паузы.', value: draft.retry.maxDelayMs, min: 1, onChange: (value) => change(['retry', 'maxDelayMs'], value) }),
      React.createElement(NumberRow, { label: 'Jitter', hint: '0.15 означает случайное отклонение ±15%.', value: draft.retry.jitterRatio, min: 0, max: 1, step: .01, onChange: (value) => change(['retry', 'jitterRatio'], value) }),
      React.createElement(ToggleRow, { label: 'Учитывать Retry-After', hint: 'Использовать рекомендованную сервером паузу.', checked: draft.retry.respectRetryAfter, onChange: (value) => change(['retry', 'respectRetryAfter'], value) }),
    ),
    React.createElement('section', { style: cardStyle },
      React.createElement('h3', { style: { margin: 0 } }, 'Интернет'),
      React.createElement(ToggleRow, { label: 'Интернет-поиск включён', hint: 'Публичный Bing RSS без отдельного API-ключа.', checked: draft.search.enabled, onChange: (value) => change(['search', 'enabled'], value) }),
      React.createElement(NumberRow, { label: 'Таймаут поиска, мс', hint: 'Минимум 1000 мс.', value: draft.search.timeoutMs, min: 1000, onChange: (value) => change(['search', 'timeoutMs'], value) }),
      React.createElement('small', { style: { opacity: .7 } }, `Провайдер: ${draft.search.providerId} · ${draft.search.endpoint}`),
    ),
    React.createElement('div', { style: { display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' } },
      React.createElement('button', { type: 'button', style: { ...buttonStyle, fontWeight: 600 }, disabled: !dirty || !!validation || !snapshot.writable, onClick: save }, 'Сохранить'),
      React.createElement('button', { type: 'button', style: buttonStyle, disabled: !snapshot.writable, onClick: reset }, 'Сбросить к YAML'),
      React.createElement('span', { style: { opacity: .75 } }, validation ?? status ?? ''),
    ),
  );
}

function apply(ctx) {
  ctx.inject(['commandUi', 'sessions', 'uiConversation', 'conversation'], (scope) => {
    scope.effect(() => scope.commandUi.register({
      name: 'retry',
      description: () => 'Повторить последний текстовый запрос вручную',
      available: () => true,
      ui: {
        kind: 'action',
        run: (session) => {
          void repeatLast(scope, session.sessionId);
        },
      },
    }), 'dsh-plugin-resilience: /retry command');
  });

  // Видимая кнопка у поля ввода, в отличие от команды /retry в палитре.
  ctx.inject(['slots', 'sessions', 'uiConversation', 'conversation'], (scope) => {
    scope.slots.inject('conversation.composer.dock', () => scope.slots.register({
      name: 'conversation.composer.dock',
      id: 'resilience-retry',
      order: 20,
      inject: (sessionId) => ({ sessionId }),
    }, ({ sessionId }) => React.createElement(RetryButton, {
      sessionId,
      sessions: scope.sessions,
      repeat: (id) => repeatLast(scope, id, true),
    })));
  });

  ctx.inject(['slots', 'settingsScope'], (scope) => {
    const settings = scope.settingsScope.bind({ namespace: SETTINGS_NAMESPACE });
    scope.slots.inject('settings.section', () => scope.slots.register({
      name: 'settings.section',
      id: 'resilience',
      order: 75,
      label: 'Resilience',
    }, () => React.createElement(ResilienceSettings, { settings })));
  });
}

  exports.apply = apply;
  exports.inject = inject;
  return module.exports;
} });
