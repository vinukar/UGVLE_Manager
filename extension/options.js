const $ = id => document.getElementById(id);
async function load() {
  const saved = await chrome.storage.local.get(['appUrl','syncKey']);
  $('appUrl').value = saved.appUrl || 'https://ugvle-manager.onrender.com';
  $('syncKey').value = saved.syncKey || '';
}
async function save() {
  const appUrl = $('appUrl').value.trim().replace(/\/$/,'');
  const syncKey = $('syncKey').value.trim();
  if (!/^https:\/\//i.test(appUrl) || !syncKey) throw new Error('Enter the HTTPS app URL and the server sync key.');
  await chrome.storage.local.set({appUrl,syncKey});
}
$('save').addEventListener('click', async () => {
  try { await save(); $('status').textContent = 'Settings saved in this Chrome profile.'; }
  catch (error) { $('status').textContent = error.message; }
});
$('generate').addEventListener('click', () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  $('syncKey').value = [...bytes].map(value => value.toString(16).padStart(2,'0')).join('');
  $('syncKey').type = 'text';
  $('status').textContent = 'Copy this key into Render as EXTENSION_SYNC_KEY, save and redeploy, then save it here.';
});
$('test').addEventListener('click', async () => {
  try {
    await save();
    const result = await chrome.runtime.sendMessage({type:'UGVLE_SYNC_NOW'});
    $('status').textContent = result?.ok ? 'Connected. Saved captures synchronized.' : (result?.error || 'Connection failed.');
  } catch (error) { $('status').textContent = error.message; }
});
load();
