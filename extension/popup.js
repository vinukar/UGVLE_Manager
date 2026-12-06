const $ = id => document.getElementById(id);
async function refresh() {
  const response = await chrome.runtime.sendMessage({type:'UGVLE_GET_STATE'});
  const state = response?.state || {};
  $('course-count').textContent = (state.courses || []).length;
  $('event-count').textContent = (state.events || []).length;
  $('announcement-count').textContent = (state.announcements || []).length;
  $('dashboard').href = state.appUrl || 'https://ugvle-manager.onrender.com';
  $('status').textContent = state.lastError || (state.lastSync ? `Last synced ${new Date(state.lastSync).toLocaleString()}` : 'Ready to sync');
}
document.addEventListener('DOMContentLoaded', refresh);
$('sync').addEventListener('click', async () => {
  $('status').textContent = 'Syncing saved captures…';
  const result = await chrome.runtime.sendMessage({type:'UGVLE_SYNC_NOW'});
  $('status').textContent = result?.ok ? `Synced ${result.result.received.events} activities and ${result.result.received.announcements} notices.` : (result?.error || 'Sync failed. Check settings.');
  refresh();
});
$('capture').addEventListener('click', async () => {
  const [tab] = await chrome.tabs.query({active:true,currentWindow:true});
  if (!tab?.url?.startsWith('https://ugvle.ucsc.cmb.ac.lk/')) {
    $('hint').textContent = 'Open a UCSC Moodle page first.'; return;
  }
  await chrome.tabs.sendMessage(tab.id,{type:'UGVLE_CAPTURE_NOW'}).catch(() => {});
  $('hint').textContent = 'Reading visible page data. Open the sync status below in a moment.';
});
$('backup').addEventListener('click', async () => {
  const response = await chrome.runtime.sendMessage({type:'UGVLE_GET_STATE'});
  const state = response?.state || {};
  const backup = {courses:state.courses || [],events:state.events || [],announcements:state.announcements || [],exportedAt:new Date().toISOString()};
  const blob = new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a'); link.href = url; link.download = 'ugvle-manager-backup.json'; link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
});
$('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
