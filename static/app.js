const DAYS = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
let dashboardData = null;
let allEvents = [];
let allAnnouncements = [];
let currentFilter = 'all';
let toastTimer = null;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHTML(value = '') {
  return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
function safeURL(value) {
  try { const url = new URL(value, window.location.origin); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; }
  catch { return ''; }
}
function showToast(message, isError = false) {
  const node = $('#toast');
  node.textContent = message;
  node.style.background = isError ? '#8c3545' : '#203657';
  node.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove('show'), 3400);
}
async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {'Content-Type':'application/json', ...(options.headers || {})},
  });
  let payload;
  try { payload = await response.json(); } catch { payload = {}; }
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload;
}
function dateParts(ts) {
  const date = new Date(Number(ts) * 1000);
  return {
    day: new Intl.DateTimeFormat('en-LK', {day:'2-digit'}).format(date),
    month: new Intl.DateTimeFormat('en-LK', {month:'short'}).format(date),
    date: new Intl.DateTimeFormat('en-LK', {weekday:'short',day:'numeric',month:'short'}).format(date),
    time: new Intl.DateTimeFormat('en-LK', {hour:'numeric',minute:'2-digit'}).format(date),
  };
}
function timeLabel(value) {
  if (!value) return '';
  const [hour, minute] = String(value).split(':').map(Number);
  const date = new Date(); date.setHours(hour, minute, 0, 0);
  return new Intl.DateTimeFormat('en-LK', {hour:'numeric',minute:'2-digit'}).format(date);
}
function dueText(event) {
  if (!event.due_at) return 'No due date';
  const hours = Number(event.hours_left);
  if (hours < 0) return 'Overdue';
  if (hours < 1) return 'Due in less than 1h';
  if (hours < 24) return `Due in ${Math.ceil(hours)}h`;
  const days = Math.ceil(hours / 24);
  if (days === 1) return 'Due tomorrow';
  return `Due in ${days} days`;
}
function kindTag(kind) {
  const label = ({assignment:'Assignment',quiz:'Quiz',exam:'Exam',moodle_event:'Calendar',task:'Task',other:'Other'})[kind] || kind || 'Task';
  return `<span class="kind-tag ${escapeHTML(kind)}">${escapeHTML(label)}</span>`;
}
function eventRow(event, compact = false) {
  const date = event.due_at ? dateParts(event.due_at) : {day:'—',month:'—',date:'No due date',time:''};
  const overdue = Number(event.hours_left) < 0;
  const urgent = !!event.due_at && !overdue && Number(event.hours_left) <= 24;
  const dueClass = overdue || urgent ? 'urgent' : event.due_at && Number(event.hours_left) <= 72 ? 'soon' : '';
  const title = escapeHTML(event.title);
  const url = safeURL(event.url);
  const titleHTML = url ? `<a href="${escapeHTML(url)}" target="_blank" rel="noreferrer">${title}</a>` : title;
  return `<div class="event-row ${compact ? 'compact' : ''}">
    <div class="date-tile"><b>${escapeHTML(date.day)}</b><span>${escapeHTML(date.month)}</span></div>
    <div class="event-main"><strong>${titleHTML}${kindTag(event.kind)}</strong><div class="event-meta">${escapeHTML(event.course || 'Personal task')} · ${escapeHTML(date.date)}${date.time ? `, ${escapeHTML(date.time)}` : ''}</div></div>
    <div class="event-end"><span class="due-label ${dueClass}">${escapeHTML(dueText(event))}</span><button class="event-check ${event.done ? 'done' : ''}" data-done="${event.id}" title="Mark complete">${event.done ? '✓' : ''}</button></div>
  </div>`;
}
function lectureRow(item) {
  return `<div class="lecture-row"><div class="lecture-time">${escapeHTML(timeLabel(item.start_time))}<br><span style="color:#a0aaba;font-weight:400">${escapeHTML(timeLabel(item.end_time))}</span></div><div class="lecture-line"></div><div class="lecture-info"><strong>${escapeHTML(item.course)}</strong><span>${escapeHTML(item.venue || 'Venue not set')}${item.note ? ` · ${escapeHTML(item.note)}` : ''}</span></div></div>`;
}
function changeCard(change) {
  const detail = change.details || {};
  const exact = change.change_type === 'lecture_reschedule';
  const source = safeURL(change.url);
  return `<div class="change-card"><div class="change-card-top"><span class="change-dot"></span><span class="muted small">${escapeHTML(change.course || 'Course announcement')}</span></div><strong>${escapeHTML(change.summary)}</strong><p>Announcement: ${escapeHTML(change.subject || 'Course notice')}</p>
    <div class="change-actions">${exact ? `<button class="mini-button apply" data-apply-change="${change.id}">Review & apply</button>` : ''}<button class="mini-button" data-dismiss-change="${change.id}">Dismiss</button>${source ? `<a class="mini-button" href="${escapeHTML(source)}" target="_blank" rel="noreferrer">Open notice ↗</a>` : ''}</div>
  </div>`;
}
function announcementRow(item) {
  const source = safeURL(item.url);
  const posted = item.posted_at ? new Intl.DateTimeFormat('en-LK',{dateStyle:'medium'}).format(new Date(item.posted_at * 1000)) : 'Date unavailable';
  const body = (item.message || '').slice(0, 170);
  return `<div class="announcement-row"><strong>${escapeHTML(item.subject)}</strong><p>${escapeHTML(item.course || 'Course')} · ${escapeHTML(posted)}<br>${escapeHTML(body)}${body.length >= 170 ? '…' : ''}</p>${source ? `<a href="${escapeHTML(source)}" target="_blank" rel="noreferrer">Open announcement ↗</a>` : ''}</div>`;
}
function setEmpty(node, title, text) {
  node.classList.add('empty-state');
  node.innerHTML = `<div class="empty-state"><div class="empty-icon">◷</div><strong>${escapeHTML(title)}</strong><span>${escapeHTML(text)}</span></div>`;
}
function renderDashboard(data) {
  const stats = data.stats || {};
  $('#stat-upcoming').textContent = stats.due_soon || 0;
  $('#stat-overdue').textContent = stats.overdue || 0;
  $('#stat-lectures').textContent = stats.lectures_today || 0;
  $('#stat-changes').textContent = stats.pending_changes || 0;
  $('#nav-deadline-count').textContent = stats.due_soon || 0;
  $('#nav-change-count').textContent = stats.pending_changes || 0;
  const today = new Date();
  $('#today-label').textContent = new Intl.DateTimeFormat('en-LK',{weekday:'long',day:'numeric',month:'long'}).format(today).toUpperCase();
  $('#today-date').textContent = new Intl.DateTimeFormat('en-LK',{weekday:'long',day:'numeric',month:'long'}).format(today);
  $('#greeting').textContent = `${today.getHours() < 12 ? 'Good morning' : today.getHours() < 17 ? 'Good afternoon' : 'Good evening'}`;

  const eventsNode = $('#dashboard-events');
  const upcoming = (data.events || []).filter(e => !e.done && Number(e.hours_left) >= 0).slice(0,5);
  if (upcoming.length) { eventsNode.classList.remove('empty-state'); eventsNode.innerHTML = upcoming.map(e => eventRow(e, true)).join(''); }
  else setEmpty(eventsNode, 'Nothing due right now', 'Add a task or deadline to get started.');

  const todayNode = $('#today-lectures');
  const lectures = data.today_lectures || [];
  if (lectures.length) { todayNode.classList.remove('empty-state'); todayNode.innerHTML = lectures.map(lectureRow).join(''); }
  else setEmpty(todayNode, 'No lectures scheduled', 'Add your weekly lecture times.');

  const changesNode = $('#dashboard-changes');
  const changes = data.pending_changes || [];
  if (changes.length) { changesNode.classList.remove('empty-state'); changesNode.innerHTML = changes.slice(0,3).map(changeCard).join(''); }
  else setEmpty(changesNode, 'No changes detected', 'Review Moodle notices and update your planner when needed.');

  const announcementNode = $('#dashboard-announcements');
  const announcements = data.announcements || [];
  if (announcements.length) { announcementNode.classList.remove('empty-state'); announcementNode.innerHTML = announcements.slice(0,4).map(announcementRow).join(''); }
  else setEmpty(announcementNode, 'No announcements saved', 'Use Moodle to read notices, then add important dates here.');
}
function renderEvents() {
  const events = allEvents.filter(e => {
    if (currentFilter === 'all') return true;
    if (currentFilter === 'overdue') return !e.done && Number(e.hours_left) < 0;
    if (currentFilter === 'task') return ['task','other'].includes(e.kind);
    return e.kind === currentFilter;
  });
  $('#event-count').textContent = `${events.length} item${events.length === 1 ? '' : 's'}`;
  const node = $('#all-events');
  if (!events.length) { setEmpty(node, 'No matching activities', 'Try another filter or add a task.'); return; }
  node.classList.remove('empty-state');
  node.innerHTML = events.map(e => eventRow(e)).join('');
}
function renderTimetable(items) {
  const today = new Date().getDay();
  const currentDay = (today + 6) % 7;
  const groups = Array.from({length:7}, () => []);
  items.forEach(item => { if (Number.isInteger(Number(item.day_of_week)) && Number(item.day_of_week) >= 0 && Number(item.day_of_week) <= 6) groups[Number(item.day_of_week)].push(item); });
  $('#week-grid').innerHTML = DAYS.map((day, index) => `<div class="day-column ${index === currentDay ? 'today' : ''}"><div class="day-head">${day}${index === currentDay ? ' · Today' : ''}</div>${groups[index].length ? groups[index].map(item => `<div class="lecture-card"><button data-delete-lecture="${item.id}" title="Remove lecture">×</button><strong>${escapeHTML(item.course)}</strong><span>${escapeHTML(timeLabel(item.start_time))} – ${escapeHTML(timeLabel(item.end_time))}</span><span>${escapeHTML(item.venue || 'Venue not set')}</span></div>`).join('') : '<div class="day-empty">No lectures</div>'}</div>`).join('');
}
function renderAnnouncements(announcements, changes) {
  const changesNode = $('#all-changes');
  changesNode.innerHTML = changes.length ? changes.map(changeCard).join('') : `<div class="empty-state"><div class="empty-icon">◉</div><strong>Nothing to review</strong><span>Detected changes will appear here.</span></div>`;
  const announcementsNode = $('#all-announcements');
  announcementsNode.innerHTML = announcements.length ? announcements.map(announcementRow).join('') : `<div class="empty-state"><div class="empty-icon">▤</div><strong>No announcements saved</strong><span>This browser-only planner does not read your Moodle account.</span></div>`;
}
function renderStatus(status) {
  const synced = !!status.last_sync;
  $('#connection-dot').classList.toggle('online', synced);
  $('#connection-title').textContent = synced ? 'Moodle extension synced' : 'Waiting for Moodle extension';
  $('#connection-subtitle').textContent = status.extension_sync_enabled ? 'Local Chrome backup is enabled' : 'Add EXTENSION_SYNC_KEY on Render';
  $('#last-sync').textContent = status.last_sync_iso ? `Synced ${new Intl.DateTimeFormat('en-LK',{hour:'numeric',minute:'2-digit'}).format(new Date(status.last_sync * 1000))}` : 'Waiting for extension';
  const extensionPill = $('#extension-pill');
  if (extensionPill) {
    extensionPill.textContent = synced ? 'Synced' : status.extension_sync_enabled ? 'Ready' : 'Key needed';
    extensionPill.className = `pill ${synced || status.extension_sync_enabled ? 'pill-on' : ''}`;
  }
  const extensionSync = $('#extension-last-sync');
  if (extensionSync) extensionSync.textContent = status.last_sync_iso ? new Intl.DateTimeFormat('en-LK',{dateStyle:'medium',timeStyle:'short'}).format(new Date(status.last_sync * 1000)) : 'Not synced yet';
  $('#email-pill').textContent = status.smtp_configured ? 'Configured' : 'Not configured';
  $('#email-pill').className = `pill ${status.smtp_configured ? 'pill-on' : ''}`;
  $('#push-pill').textContent = status.push_configured ? 'Server ready' : 'Server setup needed';
  $('#push-pill').className = `pill ${status.push_configured ? 'pill-on' : ''}`;
}

async function refreshAll() {
  const [status, dashboard, events, announcements, changes, timetable] = await Promise.all([
    api('/api/status'), api('/api/dashboard'), api('/api/events'), api('/api/announcements'), api('/api/changes'), api('/api/timetable')
  ]);
  dashboardData = dashboard; allEvents = events; allAnnouncements = announcements;
  renderStatus(status); renderDashboard(dashboard); renderEvents(); renderTimetable(timetable); renderAnnouncements(announcements, changes);
}
function openModal(type) {
  $('#modal-backdrop').hidden = false;
  $('#event-form').hidden = type !== 'event';
  $('#lecture-form').hidden = type !== 'lecture';
  $('#modal-eyebrow').textContent = type === 'event' ? 'NEW ACADEMIC ITEM' : 'WEEKLY SCHEDULE';
  $('#modal-title').textContent = type === 'event' ? 'Add task or deadline' : 'Add lecture';
  setTimeout(() => (type === 'event' ? $('#event-form input[name="title"]') : $('#lecture-form input[name="course"]')).focus(), 30);
}
function closeModal() { $('#modal-backdrop').hidden = true; $('#event-form').reset(); $('#lecture-form').reset(); }
function showPage(page) {
  $$('.page').forEach(p => p.classList.toggle('active', p.id === `page-${page}`));
  $$('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.page === page));
  $('#page-crumb').textContent = ({dashboard:'Dashboard',deadlines:'Deadlines',timetable:'Timetable',announcements:'Announcements',settings:'Settings'})[page] || 'Dashboard';
  $('#sidebar').classList.remove('open');
  window.scrollTo({top:0,behavior:'smooth'});
}

async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    showToast('Push notifications are not supported by this browser.', true); return;
  }
  try {
    const status = await api('/api/status');
    if (!status.push_configured) throw new Error('The app server needs VAPID keys first. See the README setup steps.');
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Notification permission was not granted.');
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const keyData = await api('/api/push/public-key');
      subscription = await registration.pushManager.subscribe({userVisibleOnly:true, applicationServerKey:urlBase64ToUint8Array(keyData.public_key)});
    }
    await api('/api/push/subscribe', {method:'POST',body:JSON.stringify(subscription)});
    showToast('Browser notifications enabled on this device.');
  } catch (error) { showToast(error.message, true); }
}
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  return Uint8Array.from([...raw].map(char => char.charCodeAt(0)));
}

// Navigation and action buttons.
document.addEventListener('click', async event => {
  const nav = event.target.closest('[data-page]');
  if (nav) { showPage(nav.dataset.page); return; }
  const go = event.target.closest('[data-go]');
  if (go) { showPage(go.dataset.go); return; }
  const open = event.target.closest('[data-open-modal]');
  if (open) { openModal(open.dataset.openModal); return; }
  const done = event.target.closest('[data-done]');
  if (done) {
    try { await api(`/api/events/${done.dataset.done}`, {method:'PATCH',body:JSON.stringify({done:!done.classList.contains('done')})}); await refreshAll(); showToast('Task updated.'); }
    catch (error) { showToast(error.message,true); }
    return;
  }
  const delLecture = event.target.closest('[data-delete-lecture]');
  if (delLecture) {
    if (!confirm('Remove this lecture from your timetable?')) return;
    try { await api(`/api/timetable/${delLecture.dataset.deleteLecture}`, {method:'DELETE'}); await refreshAll(); showToast('Lecture removed.'); }
    catch (error) { showToast(error.message,true); }
    return;
  }
  const apply = event.target.closest('[data-apply-change]');
  if (apply) {
    if (!confirm('Apply this announcement to the matching timetable entry?')) return;
    try { const result = await api(`/api/changes/${apply.dataset.applyChange}/apply`, {method:'POST',body:'{}'}); await refreshAll(); showToast(result.message || 'Timetable updated.'); }
    catch (error) { showToast(error.message,true); }
    return;
  }
  const dismiss = event.target.closest('[data-dismiss-change]');
  if (dismiss) {
    try { await api(`/api/changes/${dismiss.dataset.dismissChange}/dismiss`, {method:'POST',body:'{}'}); await refreshAll(); showToast('Change dismissed.'); }
    catch (error) { showToast(error.message,true); }
  }
});

$('#mobile-menu').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
$('#close-modal').addEventListener('click', closeModal);
$('#cancel-modal').addEventListener('click', closeModal);
$('#cancel-modal-lecture').addEventListener('click', closeModal);
$('#modal-backdrop').addEventListener('click', event => { if (event.target === $('#modal-backdrop')) closeModal(); });
$('#event-form').addEventListener('submit', async event => {
  event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget));
  try { await api('/api/events',{method:'POST',body:JSON.stringify(data)}); closeModal(); await refreshAll(); showToast('Task saved.'); }
  catch (error) { showToast(error.message,true); }
});
$('#lecture-form').addEventListener('submit', async event => {
  event.preventDefault(); const data = Object.fromEntries(new FormData(event.currentTarget)); data.day_of_week = Number(data.day_of_week);
  try { await api('/api/timetable',{method:'POST',body:JSON.stringify(data)}); closeModal(); await refreshAll(); showToast('Lecture added to your timetable.'); }
  catch (error) { showToast(error.message,true); }
});
$('#event-filters').addEventListener('click', event => {
  const tab = event.target.closest('[data-filter]'); if (!tab) return;
  currentFilter = tab.dataset.filter;
  $$('.filter-tab').forEach(t => t.classList.toggle('active', t === tab));
  renderEvents();
});
$('#enable-push').addEventListener('click', enablePush);
$('#test-notifications').addEventListener('click', async () => {
  try { const result = await api('/api/notifications/test',{method:'POST',body:'{}'}); $('#notification-result').textContent = `Email sent: ${result.email_sent ? 'yes' : 'no'} · Push deliveries: ${result.push_deliveries}.`; showToast('Test notification request completed.'); }
  catch (error) { showToast(error.message,true); }
});

(async function init() {
  try {
    if ('serviceWorker' in navigator) await navigator.serviceWorker.register('/sw.js');
    await refreshAll();
  } catch (error) {
    showToast(error.message || 'Could not load the dashboard.', true);
    console.error(error);
  }
  window.setInterval(() => { if (!document.hidden) refreshAll().catch(() => {}); }, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshAll().catch(() => {}); });
})();
