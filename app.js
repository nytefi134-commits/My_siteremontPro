(() => {
  'use strict';

  // In production, REMONTPRO_API_URL can be set or defaults to window.location.origin
  const API_BASE = String(window.REMONTPRO_API_URL || window.location.origin || '').replace(/\/+$/, '');

  const tg = window.Telegram?.WebApp;
  const state = {
    user: null,
    projects: [],
    activeProject: null,
    notifications: [],
    activeTab: 'projects'
  };

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => document.querySelectorAll(selector);

  const authBlock = $('#auth');
  const dashboard = $('#dashboard');
  const message = $('#message');
  const logoutBtn = $('#logout-btn');

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    })[char]);
  }

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.style.color = isError ? '#ff8b8b' : '';
  }

  async function api(path, options = {}) {
    const response = await fetch(`${API_BASE}/api${path}`, {
      ...options,
      credentials: 'include',
      headers: {
        ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers
      }
    });

    let data;
    try {
      data = await response.json();
    } catch {
      throw new Error('Сервер вернул некорректный ответ.');
    }

    if (!response.ok || data.success === false) {
      throw new Error(data.error || `Ошибка сервера: ${response.status}`);
    }

    return data;
  }

  function translateStatus(status) {
    const map = {
      planned: 'Запланирован',
      active: 'В работе',
      paused: 'Приостановлен',
      completed: 'Завершён',
      cancelled: 'Отменён',
      new: 'Новая',
      in_progress: 'В работе',
      waiting: 'Ожидание',
      done: 'Готово',
      draft: 'Черновик',
      sent: 'На согласовании',
      approved: 'Согласована',
      rejected: 'Отклонена',
      pending: 'Ожидает',
      done: 'Выполнено'
    };
    return map[status] || status;
  }

  function showDashboard() {
    authBlock.hidden = true;
    dashboard.hidden = false;
    logoutBtn.hidden = false;

    const name = [state.user?.firstName, state.user?.lastName]
      .filter(Boolean)
      .join(' ');

    $('#account').textContent = name || 'Клиент';
    if (state.user?.isAdmin) {
      $('#account').textContent += ' · Админ';
    }

    // Populate profile form
    $('#profile-first-name').value = state.user?.firstName || '';
    $('#profile-last-name').value = state.user?.lastName || '';
    $('#profile-phone').value = state.user?.phone || '';
    $('#profile-telegram-id').value = state.user?.telegramId || '';
  }

  function renderProjects() {
    const container = $('#projects');
    if (!state.projects.length) {
      container.innerHTML = `
        <div class="project-card">
          <h3>Пока нет проектов</h3>
          <p>Создайте заявку кнопкой выше, и наш менеджер свяжется с вами.</p>
        </div>`;
      return;
    }

    container.innerHTML = state.projects.map((project) => `
      <article class="project-card" data-project-id="${escapeHtml(project.id)}">
        <h3>${escapeHtml(project.title || 'Проект ремонта')}</h3>
        <p>${escapeHtml(project.address || 'Адрес не указан')}</p>
        <span class="project-status">
          ${escapeHtml(translateStatus(project.status))}
        </span>
      </article>
    `).join('');
  }

  async function loadData() {
    try {
      const [projectsData, notifData] = await Promise.all([
        api('/projects'),
        api('/notifications').catch(() => ({ notifications: [] }))
      ]);

      state.projects = Array.isArray(projectsData.projects) ? projectsData.projects : [];
      state.notifications = Array.isArray(notifData.notifications) ? notifData.notifications : [];

      renderProjects();
      renderNotifications();
    } catch (error) {
      showMessage(error.message, true);
    }
  }

  function renderNotifications() {
    const container = $('#notifications-list');
    const badge = $('#notif-badge');

    if (state.notifications.length) {
      badge.textContent = state.notifications.length;
      badge.hidden = false;
    } else {
      badge.hidden = true;
    }

    if (!state.notifications.length) {
      container.innerHTML = `<p class="muted">Уведомлений пока нет.</p>`;
      return;
    }

    container.innerHTML = state.notifications.map((n) => `
      <div class="notif-card">
        <div><strong>${escapeHtml(n.kind)}</strong></div>
        <div class="notif-date">${new Date(n.created_at).toLocaleString('ru-RU')}</div>
      </div>
    `).join('');
  }

  async function authenticateWithInitData() {
    if (!tg?.initData) {
      throw new Error('Telegram initData не найден. Войдите по коду из бота (/code).');
    }

    showMessage('Проверяем авторизацию Telegram…');
    const data = await api('/auth/telegram', {
      method: 'POST',
      body: JSON.stringify({ initData: tg.initData })
    });

    state.user = data.user;
    showDashboard();
    await loadData();
    showMessage('');
  }

  async function authenticateWithCode(code) {
    if (!code || code.length !== 6) {
      throw new Error('Введите 6-значный код из Telegram-бота.');
    }

    showMessage('Проверяем код…');
    const data = await api('/auth/code', {
      method: 'POST',
      body: JSON.stringify({ code })
    });

    state.user = data.user;
    showDashboard();
    await loadData();
    showMessage('');
  }

  async function openProject(projectId) {
    const project = state.projects.find((p) => String(p.id) === String(projectId));
    if (!project) return;

    state.activeProject = project;
    $('#projects').parentElement.hidden = true;
    $('#project-detail').hidden = false;

    const container = $('#project-detail-content');
    container.innerHTML = `<p class="muted">Загрузка данных проекта…</p>`;

    try {
      const [stagesData, updatesData, mediaData, estimatesData, docsData] = await Promise.all([
        api(`/projects/${encodeURIComponent(projectId)}/stages`).catch(() => ({ stages: project.stages || [] })),
        api(`/projects/${encodeURIComponent(projectId)}/updates`),
        api(`/projects/${encodeURIComponent(projectId)}/media`),
        api(`/projects/${encodeURIComponent(projectId)}/estimates`),
        api(`/projects/${encodeURIComponent(projectId)}/documents`)
      ]);

      const stages = Array.isArray(stagesData.stages) ? stagesData.stages : [];
      const updates = Array.isArray(updatesData.updates) ? updatesData.updates : [];
      const media = Array.isArray(mediaData.media) ? mediaData.media : [];
      const estimates = Array.isArray(estimatesData.estimates) ? estimatesData.estimates : [];
      const documents = Array.isArray(documentsData.documents) ? documentsData.documents : [];

      const doneStages = stages.filter((s) => s.status === 'done').length;
      const progressPercent = stages.length ? Math.round((doneStages / stages.length) * 100) : 0;

      container.innerHTML = `
        <div class="panel">
          <h2>${escapeHtml(project.title)}</h2>
          <p><strong>Адрес:</strong> ${escapeHtml(project.address || 'Не указан')}</p>
          <p><strong>Статус:</strong> <span class="project-status">${escapeHtml(translateStatus(project.status))}</span></p>
          <p>${escapeHtml(project.description || '')}</p>

          <div style="margin-top: 15px;">
            <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--muted);">
              <span>Прогресс ремонта</span>
              <span>${progressPercent}% (${doneStages}/${stages.length} этапов)</span>
            </div>
            <div class="progress-container">
              <div class="progress-bar" style="width: ${progressPercent}%;"></div>
            </div>
          </div>
        </div>

        <div class="panel">
          <h3>Этапы работ</h3>
          <div class="stages-list">
            ${stages.length ? stages.map((s) => `
              <div class="stage-item">
                <div>
                  <strong>${escapeHtml(s.title)}</strong>
                  ${s.description ? `<p style="margin:4px 0 0; color:var(--muted); font-size:11px;">${escapeHtml(s.description)}</p>` : ''}
                </div>
                <span class="stage-status ${s.status}">${translateStatus(s.status)}</span>
              </div>
            `).join('') : '<p class="muted">Этапы пока не добавлены.</p>'}
          </div>
        </div>

        <div class="panel">
          <h3>Сметы</h3>
          <div class="estimates-list">
            ${estimates.length ? estimates.map((e) => `
              <div class="estimate-card">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <strong>${escapeHtml(e.title)}</strong>
                  <span class="project-status">${translateStatus(e.status)}</span>
                </div>
                <p style="font-size:16px; font-weight:700; color:var(--gold); margin:6px 0;">
                  ${Number(e.total_amount).toLocaleString('ru-RU')} ${escapeHtml(e.currency)}
                </p>
                ${e.status === 'sent' ? `
                  <div class="estimate-actions">
                    <button class="btn-approve" data-estimate-id="${e.id}" data-decision="approved">Согласовать</button>
                    <button class="btn-reject" data-estimate-id="${e.id}" data-decision="rejected">Отклонить</button>
                  </div>
                ` : ''}
              </div>
            `).join('') : '<p class="muted">Сметы пока не выставлены.</p>'}
          </div>
        </div>

        <div class="panel">
          <h3>Ход ремонта (Обновления)</h3>
          <div class="updates-list">
            ${updates.length ? updates.map((u) => `
              <div class="update-card">
                <p style="margin:0; white-space: pre-wrap;">${escapeHtml(u.body)}</p>
                <div class="update-date">${escapeHtml(u.first_name || 'Специалист')} · ${new Date(u.created_at).toLocaleString('ru-RU')}</div>
              </div>
            `).join('') : '<p class="muted">Обновлений пока нет.</p>'}
          </div>
        </div>

        <div class="panel">
          <h3>Фотогалерея проекта</h3>
          <div class="media-grid">
            ${media.length ? media.map((m) => `
              <div class="media-thumb">
                <a href="${escapeHtml(m.file_path.startsWith('http') ? m.file_path : '/' + m.file_path)}" target="_blank">
                  <img src="${escapeHtml(m.file_path.startsWith('http') ? m.file_path : '/' + m.file_path)}" alt="Фото" loading="lazy">
                </a>
              </div>
            `).join('') : '<p class="muted">Фотографий пока нет.</p>'}
          </div>
        </div>

        <div class="panel">
          <h3>Документы</h3>
          <div class="docs-list">
            ${documents.length ? documents.map((d) => `
              <div class="doc-card doc-row">
                <div>
                  <strong>${escapeHtml(d.title)}</strong>
                  <div class="doc-meta">${new Date(d.created_at).toLocaleDateString('ru-RU')}</div>
                </div>
                <a href="${API_BASE}/api/projects/${encodeURIComponent(projectId)}/documents/${encodeURIComponent(d.id)}/download" class="btn-download" target="_blank">Скачать</a>
              </div>
            `).join('') : '<p class="muted">Документов пока нет.</p>'}
          </div>
        </div>
      `;

      // Bind estimate response buttons
      container.querySelectorAll('[data-estimate-id]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await api(`/projects/${encodeURIComponent(projectId)}/estimates/${encodeURIComponent(btn.dataset.estimateId)}/respond`, {
              method: 'POST',
              body: JSON.stringify({ decision: btn.dataset.decision })
            });
            showMessage('Ответ по смете успешно отправлен!');
            openProject(projectId);
          } catch (err) {
            showMessage(err.message, true);
          }
        });
      });

    } catch (err) {
      container.innerHTML = `<p style="color:var(--danger);">${escapeHtml(err.message)}</p>`;
    }
  }

  // Event Listeners
  $('#login').addEventListener('click', async () => {
    try {
      await authenticateWithInitData();
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  $('#login-code-btn').addEventListener('click', async () => {
    try {
      await authenticateWithCode($('#login-code').value.trim());
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  logoutBtn.addEventListener('click', async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch {}
    state.user = null;
    state.projects = [];
    state.activeProject = null;
    dashboard.hidden = true;
    authBlock.hidden = false;
    logoutBtn.hidden = true;
    $('#account').textContent = 'Гость';
    showMessage('Сеанс завершен.');
  });

  $$('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('.tab-btn').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      const tabName = btn.dataset.tab;
      $$('.tab-content').forEach((content) => {
        content.hidden = content.id !== `tab-${tabName}`;
      });
      $('#project-detail').hidden = true;
      $('#projects').parentElement.hidden = false;
    });
  });

  $('#back-to-projects').addEventListener('click', () => {
    $('#project-detail').hidden = true;
    $('#projects').parentElement.hidden = false;
    state.activeProject = null;
  });

  $('#projects').addEventListener('click', (e) => {
    const card = e.target.closest('[data-project-id]');
    if (card) {
      openProject(card.dataset.projectId);
    }
  });

  $('#new-app-toggle').addEventListener('click', () => {
    const formPanel = $('#new-app-form');
    formPanel.hidden = !formPanel.hidden;
  });

  $('#application-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/applications', {
        method: 'POST',
        body: JSON.stringify({
          name: $('#app-name').value.trim(),
          phone: $('#app-phone').value.trim(),
          service: $('#app-service').value.trim(),
          message: $('#app-message').value.trim()
        })
      });
      showMessage('Заявка успешно отправлена! Менеджер свяжется с вами.');
      $('#new-app-form').hidden = true;
      $('#application-form').reset();
      await loadData();
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  $('#profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const data = await api('/me', {
        method: 'PATCH',
        body: JSON.stringify({
          firstName: $('#profile-first-name').value.trim(),
          lastName: $('#profile-last-name').value.trim(),
          phone: $('#profile-phone').value.trim()
        })
      });
      state.user = data.user;
      showDashboard();
      showMessage('Профиль успешно обновлен!');
    } catch (err) {
      showMessage(err.message, true);
    }
  });

  async function start() {
    if (tg) {
      tg.ready();
      tg.expand();
    }

    if (tg?.initData) {
      try {
        await authenticateWithInitData();
        return;
      } catch (err) {
        console.warn('Telegram initData auto-login failed:', err.message);
      }
    }

    // Try session cookie check
    try {
      const data = await api('/me');
      if (data.user) {
        state.user = data.user;
        showDashboard();
        await loadData();
        return;
      }
    } catch {}

    showMessage('Для доступа к личному кабинету войдите через Telegram или по коду из бота.');
  }

  start();
})();
