const DEFAULT_APP_URL = 'https://ugvle-manager.onrender.com';
chrome.runtime.onInstalled.addListener(() => restoreReminders().catch(() => {}));
chrome.runtime.onStartup.addListener(() => {
  restoreReminders().catch(() => {});
  syncAll().catch(() => {});
});
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name.startsWith('reminder:')) showReminder(alarm.name);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'UGVLE_CAPTURE') {
    saveCapture(message.capture)
      .then(syncAll)
      .then(result => sendResponse({ok: true, result}))
      .catch(error => sendResponse({ok: false, error: error.message}));
    return true;
  }
  if (message?.type === 'UGVLE_SYNC_NOW') {
    syncAll().then(result => sendResponse({ok: true, result}))
      .catch(error => sendResponse({ok: false, error: error.message}));
    return true;
  }
  if (message?.type === 'UGVLE_GET_STATE') {
    chrome.storage.local.get(['courses','events','announcements','lastSync','lastError','appUrl'], state => {
      sendResponse({ok: true, state: {...state, appUrl: state.appUrl || DEFAULT_APP_URL}});
    });
    return true;
  }
  if (message?.type === 'UGVLE_OPEN_OPTIONS') {
    chrome.runtime.openOptionsPage();
    sendResponse({ok: true});
  }
});

async function saveCapture(capture) {
  const current = await chrome.storage.local.get(['courses','events','announcements']);
  const courses = mergeByKey(current.courses || [], capture.courses || [], item => item.key);
  const events = mergeByKey(current.events || [], capture.events || [], item => item.key);
  const announcements = mergeByKey(current.announcements || [], capture.announcements || [], item => item.key);
  await chrome.storage.local.set({courses, events, announcements, lastCapture: Date.now()});
  await scheduleReminders(events);
  return {courses: courses.length, events: events.length, announcements: announcements.length};
}

function mergeByKey(oldItems, newItems, keyOf) {
  const map = new Map(oldItems.map(item => [keyOf(item), item]));
  for (const item of newItems) map.set(keyOf(item), {...map.get(keyOf(item)), ...item});
  return [...map.values()].slice(-1000);
}

async function syncAll() {
  const saved = await chrome.storage.local.get([
    'appUrl','syncKey','courses','events','announcements'
  ]);
  const appUrl = (saved.appUrl || DEFAULT_APP_URL).replace(/\/$/, '');
  if (!saved.syncKey) throw new Error('Add the sync key in Extension settings first.');
  const payload = {
    source: 'ugvle-manager-companion',
    courses: (saved.courses || []).slice(-100),
    events: (saved.events || []).slice(-300),
    announcements: (saved.announcements || []).slice(-100)
  };
  try {
    const response = await fetch(`${appUrl}/api/extension/sync`, {
      method: 'POST',
      headers: {'Content-Type':'application/json','X-UGVLE-Extension-Key':saved.syncKey},
      body: JSON.stringify(payload)
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `Sync failed (${response.status})`);
    await chrome.storage.local.set({lastSync: Date.now(), lastError: ''});
    return result;
  } catch (error) {
    await chrome.storage.local.set({lastError: error.message});
    throw error;
  }
}

async function restoreReminders() {
  const {events = []} = await chrome.storage.local.get('events');
  await scheduleReminders(events);
}

async function scheduleReminders(events) {
  const alarms = await chrome.alarms.getAll();
  for (const alarm of alarms) if (alarm.name.startsWith('reminder:')) await chrome.alarms.clear(alarm.name);
  const now = Date.now();
  for (const event of events) {
    const dueAt = Number(event.due_at) * 1000;
    if (!dueAt || dueAt <= now) continue;
    const id = shortKey(event.key);
    for (const hours of [24, 2, 1]) {
      const when = dueAt - hours * 3600000;
      if (when > now) chrome.alarms.create(`reminder:${id}:${hours}`, {when});
    }
  }
}

async function showReminder(alarmName) {
  const parts = alarmName.split(':');
  const hours = Number(parts.pop());
  const id = parts.at(-1);
  const {events = []} = await chrome.storage.local.get('events');
  const event = events.find(item => shortKey(item.key) === id);
  if (!event) return;
  const timing = hours === 1 ? 'in 1 hour' : `in ${hours} hours`;
  chrome.notifications.create(`ugvle:${id}:${hours}`, {
    type:'basic',
    iconUrl:chrome.runtime.getURL('icon-192.png'),
    title:`Deadline ${timing}`,
    message:`${event.title}${event.course ? ` · ${event.course}` : ''}`
  });
}

function shortKey(value) {
  let hash = 2166136261;
  for (const character of String(value)) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(36);
}
