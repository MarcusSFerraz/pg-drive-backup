import { API_ENDPOINTS, type ApiEndpointDoc } from './docs-catalog.js';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

function buildCurlExample(endpoint: ApiEndpointDoc): string {
  const baseUrl = '${BASE_URL}';
  let resolvedPath = endpoint.path;

  for (const param of endpoint.params) {
    if (param.in === 'path') {
      resolvedPath = resolvedPath.replace(`:${param.name}`, param.example);
    }
  }

  const queryParams = endpoint.params.filter((p) => p.in === 'query');
  if (queryParams.length > 0) {
    const qs = queryParams.map((p) => `${p.name}=${p.example}`).join('&');
    resolvedPath = `${resolvedPath}?${qs}`;
  }

  const lines = [`curl -X ${endpoint.method} "${baseUrl}${resolvedPath}"`];
  for (const header of endpoint.headers) {
    if (header.required || endpoint.body) {
      lines.push(`  -H "${header.name}: ${header.example}"`);
    }
  }
  if (endpoint.body) {
    lines.push(`  -d '${JSON.stringify(endpoint.body.example)}'`);
  }
  return lines.join(' \\\n');
}

function renderEndpointCard(endpoint: ApiEndpointDoc): string {
  const methodClass = endpoint.method === 'POST' ? 'badge-post' : 'badge-get';
  const authBadge = endpoint.authRequired
    ? '<span class="badge badge-auth">Bearer Token</span>'
    : '<span class="badge badge-public">Pública</span>';

  const headersHtml =
    endpoint.headers.length === 0
      ? '<p class="muted">Nenhum header obrigatório.</p>'
      : `<table class="doc-table">
          <thead>
            <tr><th>Header</th><th>Obrigatório</th><th>Exemplo</th><th>Descrição</th></tr>
          </thead>
          <tbody>
            ${endpoint.headers
              .map(
                (h) => `<tr>
                  <td><code>${escapeHtml(h.name)}</code></td>
                  <td>${h.required ? '<span class="req">Sim</span>' : 'Opcional'}</td>
                  <td><code>${escapeHtml(h.example)}</code></td>
                  <td>${escapeHtml(h.description)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>`;

  const paramsHtml =
    endpoint.params.length === 0
      ? ''
      : `<div class="section-block">
          <h4>Parâmetros</h4>
          <table class="doc-table">
            <thead>
              <tr><th>Nome</th><th>Local</th><th>Tipo</th><th>Obrigatório</th><th>Descrição</th></tr>
            </thead>
            <tbody>
              ${endpoint.params
                .map(
                  (p) => `<tr>
                    <td><code>${escapeHtml(p.name)}</code></td>
                    <td><code>${escapeHtml(p.in)}</code></td>
                    <td><code>${escapeHtml(p.type)}</code></td>
                    <td>${p.required ? '<span class="req">Sim</span>' : `Opcional${p.defaultValue ? ` (padrão: <code>${escapeHtml(p.defaultValue)}</code>)` : ''}`}</td>
                    <td>${escapeHtml(p.description)}</td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;

  const bodyHtml = !endpoint.body
    ? ''
    : `<div class="section-block">
        <h4>Payload (Body) — <code>${escapeHtml(endpoint.body.contentType)}</code> <span class="muted">(${endpoint.body.required ? 'obrigatório' : 'opcional'}: ${escapeHtml(endpoint.body.schemaSummary)})</span></h4>
        <pre class="code-block"><code>${escapeHtml(JSON.stringify(endpoint.body.example, null, 2))}</code></pre>
      </div>`;

  const responsesHtml = `<div class="section-block">
    <h4>Respostas</h4>
    ${endpoint.responses
      .map((r) => {
        const bodyText =
          typeof r.example === 'string'
            ? r.example
            : JSON.stringify(r.example, null, 2);
        const statusClass = r.status >= 400 ? 'status-err' : 'status-ok';
        return `<div class="response-item">
          <div class="response-header">
            <span class="status-pill ${statusClass}">${r.status}</span>
            <span>${escapeHtml(r.description)}</span>
          </div>
          <pre class="code-block"><code>${escapeHtml(bodyText)}</code></pre>
        </div>`;
      })
      .join('')}
  </div>`;

  const curlExample = buildCurlExample(endpoint);

  const tryParamsHtml = endpoint.params
    .map(
      (p) => `<label class="try-field">
        <span>${escapeHtml(p.name)} <small>(${escapeHtml(p.in)}${p.required ? ', obrigatório' : ''})</small></span>
        <input type="text" data-param-name="${escapeHtml(p.name)}" data-param-in="${escapeHtml(p.in)}" value="${escapeHtml(p.required ? p.example : '')}" placeholder="${escapeHtml(p.example)}" />
      </label>`
    )
    .join('');

  const tryBodyHtml = endpoint.body
    ? `<label class="try-field">
        <span>JSON Body <small>(opcional)</small></span>
        <textarea rows="4" data-body-input="true">${escapeHtml(JSON.stringify(endpoint.body.example, null, 2))}</textarea>
      </label>`
    : '';

  return `<article class="endpoint-card" id="ep-${escapeHtml(endpoint.id)}" data-endpoint-id="${escapeHtml(endpoint.id)}" data-search="${escapeHtml(`${endpoint.method} ${endpoint.path} ${endpoint.title} ${endpoint.summary}`.toLowerCase())}" data-method="${escapeHtml(endpoint.method)}">
    <header class="endpoint-header">
      <div class="endpoint-title-row">
        <span class="badge ${methodClass}">${escapeHtml(endpoint.method)}</span>
        <code class="endpoint-path">${escapeHtml(endpoint.path)}</code>
        ${authBadge}
      </div>
      <h3>${escapeHtml(endpoint.title)}</h3>
      <p class="endpoint-summary">${escapeHtml(endpoint.summary)}</p>
    </header>

    <div class="section-block">
      <h4>Headers</h4>
      ${headersHtml}
    </div>

    ${paramsHtml}
    ${bodyHtml}
    ${responsesHtml}

    <div class="section-block">
      <div class="curl-header">
        <h4>Exemplo cURL</h4>
        <button type="button" class="btn-secondary copy-curl-btn" data-curl="${escapeHtml(curlExample)}">Copiar cURL</button>
      </div>
      <pre class="code-block"><code>${escapeHtml(curlExample)}</code></pre>
    </div>

    <details class="try-box">
      <summary>Try it out — Testar rota nesta tela</summary>
      <div class="try-content">
        ${tryParamsHtml}
        ${tryBodyHtml}
        <div class="try-actions">
          <button type="button" class="btn-primary run-try-btn" data-endpoint-id="${escapeHtml(endpoint.id)}">Executar ${escapeHtml(endpoint.method)} ${escapeHtml(endpoint.path)}</button>
          <span class="try-meta" data-try-meta="${escapeHtml(endpoint.id)}"></span>
        </div>
        <pre class="code-block try-output hidden" data-try-output="${escapeHtml(endpoint.id)}"></pre>
      </div>
    </details>
  </article>`;
}

/**
 * Renders a self-contained HTML5 documentation and interactive API explorer page.
 */
export function renderDocsHtml(endpoints: ApiEndpointDoc[] = API_ENDPOINTS): string {
  const categories = Array.from(new Set(endpoints.map((ep) => ep.category)));

  const sidebarHtml = categories
    .map((category) => {
      const items = endpoints.filter((ep) => ep.category === category);
      return `<div class="nav-group">
        <div class="nav-group-title">${escapeHtml(category)}</div>
        ${items
          .map(
            (ep) => `<a class="nav-link" href="#ep-${escapeHtml(ep.id)}">
              <span class="mini-badge ${ep.method === 'POST' ? 'badge-post' : 'badge-get'}">${escapeHtml(ep.method)}</span>
              <span>${escapeHtml(ep.path)}</span>
            </a>`
          )
          .join('')}
      </div>`;
    })
    .join('');

  const cardsHtml = endpoints.map(renderEndpointCard).join('\n');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>pg-drive-backup — Documentação da API</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0d1117;
      --surface: #161b22;
      --surface-alt: #1c222b;
      --border: #30363d;
      --text: #e6edf3;
      --muted: #8b949e;
      --accent: #58a6ff;
      --get: #2ea043;
      --post: #d29922;
      --err: #f85149;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    code, pre {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.875rem;
    }
    .topbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
      padding: 14px 24px;
      background: var(--surface);
      border-bottom: 1px solid var(--border);
    }
    .brand h1 { margin: 0; font-size: 1.15rem; }
    .brand p { margin: 2px 0 0; font-size: 0.82rem; color: var(--muted); }
    .controls {
      display: flex;
      flex-wrap: wrap;
      gap: 10px;
      align-items: center;
    }
    .controls input, .controls select {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 7px 10px;
      font-size: 0.85rem;
    }
    .token-wrap {
      display: flex;
      gap: 6px;
      align-items: center;
    }
    .layout {
      display: grid;
      grid-template-columns: 270px 1fr;
      max-width: 1360px;
      margin: 0 auto;
    }
    .sidebar {
      position: sticky;
      top: 72px;
      height: calc(100vh - 72px);
      overflow-y: auto;
      padding: 20px 16px;
      border-right: 1px solid var(--border);
    }
    .nav-group { margin-bottom: 18px; }
    .nav-group-title {
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      margin-bottom: 8px;
      font-weight: 600;
    }
    .nav-link {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px 8px;
      border-radius: 6px;
      color: var(--text);
      text-decoration: none;
      font-size: 0.84rem;
      word-break: break-all;
    }
    .nav-link:hover { background: var(--surface-alt); }
    .content { padding: 24px; display: flex; flex-direction: column; gap: 20px; }
    .endpoint-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 20px;
    }
    .endpoint-card.hidden, .hidden { display: none; }
    .endpoint-title-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin-bottom: 8px;
    }
    .endpoint-path { font-size: 1rem; font-weight: 600; color: var(--accent); }
    .endpoint-header h3 { margin: 4px 0; font-size: 1.05rem; }
    .endpoint-summary { margin: 0 0 14px; color: var(--muted); font-size: 0.92rem; }
    .badge, .mini-badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 0.75rem;
      font-weight: 700;
      text-transform: uppercase;
    }
    .mini-badge { font-size: 0.65rem; padding: 1px 6px; flex-shrink: 0; }
    .badge-get { background: rgba(46, 160, 67, 0.2); color: #56d364; border: 1px solid rgba(46, 160, 67, 0.45); }
    .badge-post { background: rgba(210, 153, 34, 0.2); color: #e3b341; border: 1px solid rgba(210, 153, 34, 0.45); }
    .badge-auth { background: rgba(88, 166, 255, 0.15); color: #79c0ff; border: 1px solid rgba(88, 166, 255, 0.4); }
    .badge-public { background: rgba(139, 148, 158, 0.15); color: #c9d1d9; border: 1px solid var(--border); }
    .section-block { margin-top: 16px; }
    .section-block h4 { margin: 0 0 8px; font-size: 0.88rem; color: #c9d1d9; }
    .muted { color: var(--muted); font-size: 0.85rem; }
    .req { color: #ff7b72; font-weight: 600; }
    .doc-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.85rem;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow: hidden;
    }
    .doc-table th, .doc-table td {
      text-align: left;
      padding: 8px 10px;
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    .doc-table tr:last-child td { border-bottom: none; }
    .code-block {
      margin: 6px 0 0;
      padding: 12px;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 6px;
      overflow-x: auto;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .response-item { margin-bottom: 10px; }
    .response-header { display: flex; align-items: center; gap: 8px; font-size: 0.85rem; }
    .status-pill {
      padding: 1px 7px;
      border-radius: 4px;
      font-weight: 700;
      font-size: 0.78rem;
    }
    .status-ok { background: rgba(46, 160, 67, 0.2); color: #56d364; }
    .status-err { background: rgba(248, 81, 73, 0.2); color: #ff7b72; }
    .curl-header { display: flex; justify-content: space-between; align-items: center; }
    .btn-primary, .btn-secondary {
      cursor: pointer;
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 0.82rem;
      font-weight: 600;
      border: 1px solid var(--border);
    }
    .btn-primary { background: #238636; color: #fff; border-color: #2ea043; }
    .btn-primary:hover { background: #2ea043; }
    .btn-secondary { background: var(--surface-alt); color: var(--text); }
    .btn-secondary:hover { border-color: var(--accent); }
    .try-box {
      margin-top: 16px;
      background: var(--surface-alt);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 10px 14px;
    }
    .try-box summary { cursor: pointer; font-weight: 600; font-size: 0.88rem; color: var(--accent); }
    .try-content { margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
    .try-field { display: flex; flex-direction: column; gap: 4px; font-size: 0.82rem; }
    .try-field input, .try-field textarea {
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 8px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 0.84rem;
    }
    .try-actions { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .try-meta { font-size: 0.82rem; color: var(--muted); }
    @media (max-width: 900px) {
      .layout { grid-template-columns: 1fr; }
      .sidebar { position: static; height: auto; border-right: none; border-bottom: 1px solid var(--border); }
    }
  </style>
</head>
<body>
  <header class="topbar">
    <div class="brand">
      <h1>pg-drive-backup API Docs</h1>
      <p>Referência de rotas, headers obrigatórios, payloads e console interativo</p>
    </div>
    <div class="controls">
      <input id="searchInput" type="search" placeholder="Filtrar rotas..." aria-label="Filtrar rotas" />
      <select id="methodFilter" aria-label="Filtrar por método">
        <option value="ALL">Todos os métodos</option>
        <option value="GET">GET</option>
        <option value="POST">POST</option>
      </select>
      <div class="token-wrap">
        <input id="apiTokenInput" type="password" placeholder="API_TOKEN (Bearer)" aria-label="API Token" />
        <button id="toggleTokenBtn" type="button" class="btn-secondary">Mostrar</button>
      </div>
    </div>
  </header>

  <div class="layout">
    <aside class="sidebar">${sidebarHtml}</aside>
    <main class="content">
      ${cardsHtml}
    </main>
  </div>

  <script>
    const ENDPOINTS = ${safeJsonForScript(endpoints)};
    const tokenInput = document.getElementById('apiTokenInput');
    const toggleTokenBtn = document.getElementById('toggleTokenBtn');
    const searchInput = document.getElementById('searchInput');
    const methodFilter = document.getElementById('methodFilter');

    const savedToken = sessionStorage.getItem('pg_backup_api_token');
    if (savedToken) tokenInput.value = savedToken;

    tokenInput.addEventListener('input', () => {
      sessionStorage.setItem('pg_backup_api_token', tokenInput.value);
    });

    toggleTokenBtn.addEventListener('click', () => {
      const hidden = tokenInput.type === 'password';
      tokenInput.type = hidden ? 'text' : 'password';
      toggleTokenBtn.textContent = hidden ? 'Ocultar' : 'Mostrar';
    });

    function applyFilters() {
      const q = searchInput.value.trim().toLowerCase();
      const method = methodFilter.value;
      document.querySelectorAll('.endpoint-card').forEach((card) => {
        const matchesQuery = !q || card.dataset.search.includes(q);
        const matchesMethod = method === 'ALL' || card.dataset.method === method;
        card.classList.toggle('hidden', !(matchesQuery && matchesMethod));
      });
    }

    searchInput.addEventListener('input', applyFilters);
    methodFilter.addEventListener('change', applyFilters);

    document.querySelectorAll('.copy-curl-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const raw = btn.dataset.curl.replaceAll('\${BASE_URL}', window.location.origin);
        await navigator.clipboard.writeText(raw);
        const prev = btn.textContent;
        btn.textContent = 'Copiado!';
        setTimeout(() => { btn.textContent = prev; }, 1400);
      });
    });

    document.querySelectorAll('.run-try-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.endpointId;
        const ep = ENDPOINTS.find((item) => item.id === id);
        const card = document.getElementById('ep-' + id);
        const metaEl = card.querySelector('[data-try-meta="' + id + '"]');
        const outEl = card.querySelector('[data-try-output="' + id + '"]');

        let targetPath = ep.path;
        const query = new URLSearchParams();

        card.querySelectorAll('[data-param-name]').forEach((input) => {
          const name = input.dataset.paramName;
          const loc = input.dataset.paramIn;
          const val = input.value.trim();
          if (loc === 'path') {
            targetPath = targetPath.replace(':' + name, encodeURIComponent(val));
          } else if (loc === 'query' && val.length > 0) {
            query.set(name, val);
          }
        });

        const qs = query.toString();
        const url = qs ? targetPath + '?' + qs : targetPath;
        const headers = {};
        const token = tokenInput.value.trim();
        if (ep.authRequired && token) {
          headers['Authorization'] = 'Bearer ' + token;
        }

        let body;
        const bodyInput = card.querySelector('[data-body-input]');
        if (bodyInput && bodyInput.value.trim().length > 0) {
          headers['Content-Type'] = 'application/json';
          body = bodyInput.value;
        }

        metaEl.textContent = 'Executando...';
        outEl.classList.remove('hidden');
        const started = performance.now();

        try {
          const res = await fetch(url, { method: ep.method, headers, body });
          const elapsed = Math.round(performance.now() - started);
          metaEl.textContent = 'HTTP ' + res.status + ' (' + elapsed + ' ms)';

          const contentType = res.headers.get('content-type') || '';
          if (ep.isBinaryDownload && res.ok) {
            const blob = await res.blob();
            const dlUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = dlUrl;
            a.download = 'backup.sql.gz';
            a.click();
            URL.revokeObjectURL(dlUrl);
            outEl.textContent = 'Download iniciado (' + blob.size + ' bytes).';
            return;
          }

          const text = await res.text();
          if (contentType.includes('application/json')) {
            try {
              outEl.textContent = JSON.stringify(JSON.parse(text), null, 2);
              return;
            } catch {}
          }
          outEl.textContent = text;
        } catch (err) {
          metaEl.textContent = 'Erro de rede';
          outEl.textContent = String(err);
        }
      });
    });
  </script>
</body>
</html>`;
}
