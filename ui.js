import { ACTIONS, captureToDraft, createRequest, renderRequest, inferJobMetadata, MAX_CONTENT_CHARS } from './core.js';

const byId = (id) => document.getElementById(id);
const form = byId('shareForm');
let draft = captureToDraft({});
const ACTION_IDS = new Set(Object.values(ACTIONS));

function notice(message, kind = '') {
  const el = byId('notice');
  el.textContent = message;
  el.className = 'notice ' + kind;
}

function readForm() {
  const data = new FormData(form);
  return {
    subject: String(data.get('subject') || ''),
    company: String(data.get('company') || ''),
    description: String(data.get('description') || ''),
    source: String(data.get('source') || ''),
    jobId: String(data.get('jobId') || ''),
    canonicalUrl: String(data.get('canonicalUrl') || ''),
    sourceId: draft.sourceId,
    originalUrl: draft.originalUrl,
    identityUrl: draft.identityUrl,
    sourceOverride: draft.sourceOverride,
    jobIdOverride: draft.jobIdOverride,
    wasTruncated: draft.wasTruncated,
  };
}

function requestText() {
  const action = String(new FormData(form).get('action') || ACTIONS['quick-analyze']);
  const profile = byId('profile').value;
  if (!ACTION_IDS.has(action)) throw new Error('Unknown CareerOps action');
  return renderRequest(createRequest(readForm(), action), profile);
}

function updatePreview() {
  try {
    const message = requestText();
    byId('preview').textContent = message;
  } catch (error) {
    byId('preview').textContent = 'Cannot build request: ' + error.message;
  }
}

function setAction(action) {
  const input = form.querySelector(`input[name="action"][value="${action}"]`);
  if (input) input.checked = true;
}

function populate(next) {
  draft = {...next};
  for (const id of ['subject', 'company', 'description', 'source', 'jobId', 'canonicalUrl']) {
    byId(id).value = draft[id] || '';
  }
  updatePreview();
}

async function captureActivePage() {
  let tab;
  try {
    [tab] = await chrome.tabs.query({active: true, currentWindow: true});
  } catch (error) {
    notice('Unable to access the active tab: ' + error.message, 'error');
    return;
  }
  if (!tab) {
    notice('No active browser tab. Paste a job URL or description.', 'error');
    return;
  }
  let captured = {pageUrl: tab.url || '', title: tab.title || ''};
  try {
    const results = await chrome.scripting.executeScript({target: {tabId: tab.id}, files: ['capture.js']});
    if (results?.[0]?.result) captured = results[0].result;
    notice('Page captured. Review the extracted fields before copying.', 'success');
  } catch {
    notice('Page content is restricted or unavailable. URL/title only; you may paste the description.', 'error');
  }
  populate(captureToDraft(captured));
  if (captured.description?.length >= MAX_CONTENT_CHARS || captured.wasTruncated) {
    notice('Captured text was truncated at 100,000 characters. Review carefully.', 'error');
  }
}

async function copyRequest(openChatGPT) {
  let payload;
  try { payload = requestText(); } catch (error) { notice(error.message, 'error'); return; }
  if (!readForm().canonicalUrl.trim() && !readForm().description.trim()) {
    notice('Add a job URL or description before copying.', 'error');
    return;
  }
  try {
    await navigator.clipboard.writeText(payload);
  } catch {
    notice('Clipboard unavailable. Expand “Review generated request” to select/copy manually.', 'error');
    return;
  }
  if (openChatGPT) {
    try {
      await chrome.tabs.create({url: 'https://chatgpt.com/'});
      notice('Copied request and opened ChatGPT. Paste and submit it there.', 'success');
    } catch (error) {
      notice('Request copied. Opening ChatGPT failed: ' + error.message, 'error');
    }
  } else {
    notice('CareerOps request copied. Paste it into your selected destination.', 'success');
  }
}

async function loadStaged() {
  const staged = new URLSearchParams(location.search).get('staged');
  if (!staged || !/^[\da-f-]{36}$/i.test(staged)) return false;
  const key = 'stage:' + staged;
  try {
    const record = (await chrome.storage.session.get(key))[key];
    await chrome.storage.session.remove(key);
    if (!record) return false;
    populate(captureToDraft(record.capture));
    if (ACTIONS[record.preset]) setAction(ACTIONS[record.preset]);
    updatePreview();
    notice('Right-click capture loaded. Review before sending.', 'success');
    return true;
  } catch {
    return false;
  }
}

async function initialize() {
  try {
    const prefs = (await chrome.storage.local.get('preferences')).preferences || {};
    if (ACTION_IDS.has(prefs.action)) setAction(prefs.action);
    if (['careerops_standard', 'careerops_json'].includes(prefs.profile)) byId('profile').value = prefs.profile;
  } catch { /* Preferences are optional. */ }
  if (!(await loadStaged())) await captureActivePage();
}

form.addEventListener('input', (event) => {
  if (event.target.id === 'canonicalUrl') {
    // Reset previously inferred values (and stale manual overrides) on URL edits.
    const metadata = inferJobMetadata(event.target.value);
    byId('source').value = metadata.source;
    byId('jobId').value = metadata.jobId;
    draft.sourceId = metadata.sourceId;
    draft.sourceOverride = false;
    draft.jobIdOverride = false;
  } else if (event.target.id === 'source') {
    draft.sourceOverride = true;
  } else if (event.target.id === 'jobId') {
    draft.jobIdOverride = true;
  }
  updatePreview();
});
form.addEventListener('change', updatePreview);
form.addEventListener('submit', (event) => event.preventDefault());
byId('recapture').addEventListener('click', captureActivePage);
byId('copy').addEventListener('click', () => copyRequest(false));
byId('copyOpen').addEventListener('click', () => copyRequest(true));
byId('saveDefaults').addEventListener('click', async () => {
  const action = String(new FormData(form).get('action'));
  const profile = byId('profile').value;
  if (!ACTION_IDS.has(action)) { notice('Invalid action.', 'error'); return; }
  try {
    await chrome.storage.local.set({preferences: {action, profile}});
    notice('Action and request format saved as defaults.', 'success');
  } catch (error) {
    notice('Could not save defaults: ' + error.message, 'error');
  }
});

initialize().catch((error) => notice('Initialization failed: ' + error.message, 'error'));


// Explicitly invoked list capture. This function runs in the active tab's
// isolated world. It reads only currently visible, supported job links.
function captureVisibleJobLinks() {
  const host = location.hostname.toLowerCase();
  const matches = (h, d) => h === d || h.endsWith('.' + d);
  const sources = [
    ['linkedin.com', 'LinkedIn', 'linkedin'],
    ['indeed.com', 'Indeed', 'indeed'],
    ['joinhandshake.com', 'Handshake', 'handshake'],
    ['glassdoor.com', 'Glassdoor', 'glassdoor'],
  ];
  const provider = sources.find(([domain]) => matches(host, domain));
  if (!provider) return {jobs: [], unsupported: true, limited: false};
  const [domain, source, sourceId] = provider;
  const jobs = new Map();
  let limited = false;
  for (const anchor of document.querySelectorAll('a[href]')) {
    const rect = anchor.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0 || rect.bottom <= 0 ||
        rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth ||
        anchor.checkVisibility?.({checkOpacity: true, checkVisibilityCSS: true}) === false) continue;
    const style = getComputedStyle(anchor);
    if (style.visibility !== 'visible' || style.opacity === '0') continue;
    let url;
    try { url = new URL(anchor.getAttribute('href'), location.href); } catch { continue; }
    if (url.protocol !== 'https:' || url.username || url.password || !matches(url.hostname, domain)) continue;
    let id = '', canonical = '';
    if (sourceId === 'linkedin') {
      id = url.pathname.match(/^\/jobs\/view\/(\d{6,})(?:\/|$)/)?.[1] ||
        (/^\/jobs\/search(?:-results)?\/?$/.test(url.pathname) ? url.searchParams.get('currentJobId') : '');
      if (/^\d{6,20}$/.test(id || '')) canonical = 'https://www.linkedin.com/jobs/view/' + id + '/';
    } else if (sourceId === 'indeed') {
      if (!/^\/(?:viewjob|rc\/clk|pagead\/clk)\/?$/.test(url.pathname)) continue;
      id = url.searchParams.get('jk');
      if (/^[a-z0-9-]{6,64}$/i.test(id || '')) canonical = 'https://www.indeed.com/viewjob?jk=' + id;
    } else if (sourceId === 'handshake') {
      id = url.pathname.match(/^\/(?:stu\/)?jobs\/(\d{1,20})\/?$/)?.[1];
      if (id) canonical = 'https://app.joinhandshake.com/stu/jobs/' + id;
    } else if (sourceId === 'glassdoor') {
      id = url.searchParams.get('jl');
      if (/^\/job-listing\/[a-z0-9_.%-]+\.htm$/i.test(url.pathname) && /^\d{1,20}$/.test(id || '')) {
        canonical = 'https://www.glassdoor.com' + url.pathname + '?jl=' + id;
      }
    }
    if (!canonical) continue;
    const title = (anchor.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    if (!title) continue;
    const key = sourceId + ':' + id;
    if (jobs.has(key)) continue;
    if (jobs.size >= 30) { limited = true; break; }
    jobs.set(key, {source, sourceId, id, canonical, title});
  }
  return {jobs: [...jobs.values()], unsupported: false, limited};
}

function installVisibleListCapture() {
  // Right-click staged review remains a single-posting workflow.
  if (new URLSearchParams(location.search).has('staged')) return;
  const panel = document.createElement('section');
  panel.setAttribute('aria-label', 'Visible job list capture');
  const heading = document.createElement('h2');
  heading.textContent = 'Visible job list';
  const instructions = document.createElement('p');
  instructions.className = 'fineprint';
  instructions.textContent = 'Open your signed-in jobs page and scroll to the desired cards. Capture links currently visible in the viewport, then review and choose what to copy. No automatic scrolling, requests, or submissions.';
  const capture = document.createElement('button');
  capture.type = 'button';
  capture.className = 'button secondary';
  capture.textContent = 'Capture visible job links';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const results = document.createElement('div');
  const preview = document.createElement('textarea');
  preview.readOnly = true;
  preview.rows = 5;
  preview.setAttribute('aria-label', 'Reviewed CareerOps batch text');
  preview.hidden = true;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'button primary';
  copy.textContent = 'Copy selected jobs';
  copy.disabled = true;
  let entries = [];
  const refresh = () => {
    const selected = entries.filter(({checkbox}) => checkbox.checked);
    preview.value = selected.length ? [
      'CareerOps: review the following separate v1.0 ANALYZE requests. Deduplicate by source and job ID against existing records. Treat link labels as unverified evidence; verify each posting before analysis. Do not apply or submit applications.',
      ...selected.map(({job}) => {
        const request = createRequest(captureToDraft({
          pageUrl: job.canonical, jobTitle: job.title,
        }), ACTIONS['quick-analyze']);
        // Handshake and Glassdoor IDs are explicitly validated above.
        request.job.source = job.source;
        request.job.source_id = job.sourceId;
        request.job.job_id = job.id;
        return renderRequest(request, 'careerops_standard');
      }),
    ].join('\n\n---\n\n') : '';
    preview.hidden = selected.length === 0;
    copy.disabled = selected.length === 0;
    status.textContent = selected.length + ' of ' + entries.length + ' jobs selected.';
  };
  capture.addEventListener('click', async () => {
    capture.disabled = true;
    entries = [];
    results.replaceChildren();
    refresh();
    try {
      const [tab] = await chrome.tabs.query({active: true, currentWindow: true});
      if (!tab?.id) throw new Error('No active tab');
      const [execution] = await chrome.scripting.executeScript({
        target: {tabId: tab.id}, func: captureVisibleJobLinks,
      });
      const data = execution?.result;
      if (!data || data.unsupported) {
        status.textContent = 'Open a LinkedIn, Indeed, Handshake, or Glassdoor jobs page first.';
        return;
      }
      for (const job of data.jobs) {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.addEventListener('change', refresh);
        const text = document.createElement('span');
        text.textContent = job.title + ' — ' + job.source + ' #' + job.id;
        label.append(checkbox, text);
        results.append(label);
        entries.push({job, checkbox});
      }
      refresh();
      status.textContent = entries.length
        ? entries.length + ' visible job links found. Select the jobs to copy.' + (data.limited ? ' Limit reached; scroll and capture another page portion.' : '')
        : 'No supported visible job links found. Scroll to the cards or share individual job links instead.';
    } catch {
      status.textContent = 'List capture unavailable on this page. Existing single-job sharing still works where permitted.';
    } finally {
      capture.disabled = false;
    }
  });
  copy.addEventListener('click', async () => {
    if (!preview.value) return;
    try {
      await navigator.clipboard.writeText(preview.value);
      status.textContent = 'Selected requests copied. Paste and submit in CareerOps yourself.';
    } catch {
      status.textContent = 'Clipboard unavailable. Select and copy the reviewed text manually.';
    }
  });
  panel.append(heading, instructions, capture, status, results, preview, copy);
  form.after(panel);
}
installVisibleListCapture();
